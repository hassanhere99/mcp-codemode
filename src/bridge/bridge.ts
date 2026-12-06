import type { AuditSink } from "./audit.js";
import { canonicalJson, sha256Hex } from "./canonical.js";
import {
  ApprovalDeniedError,
  ArgsInvalidError,
  BackendError,
  BudgetExceededError,
  PolicyDeniedError,
} from "./errors.js";
import { evaluate } from "./policy.js";
import type {
  ApprovalFn,
  CallRecord,
  McpBackend,
  McpTool,
  Policy,
  TruncatedResult,
} from "./types.js";
import { createValidatorCache } from "./validate.js";

export interface BridgeOptions {
  backend: McpBackend;
  policy: Policy;
  approve: ApprovalFn;
  audit: AuditSink;
  runId: string;
}

export interface Bridge {
  call(server: string, tool: string, args: unknown): Promise<unknown>;
}

const MAX_REASON = 1000;

function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.length > MAX_REASON ? `${msg.slice(0, MAX_REASON)}...` : msg;
}

/** Longest prefix of text that fits in maxBytes of UTF-8, without splitting a character. */
function utf8Prefix(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, "utf8");
  let end = Math.min(maxBytes, buf.length);
  // Back up off UTF-8 continuation bytes so we cut on a character boundary.
  while (end > 0 && end < buf.length && (buf[end]! & 0xc0) === 0x80) end--;
  return buf.subarray(0, end).toString("utf8");
}

export function createBridge(options: BridgeOptions): Bridge {
  const { backend, approve, audit, runId } = options;
  // Snapshot so later mutation of the caller's object cannot widen access.
  const policy: Policy = {
    allow: options.policy.allow.map((e) => ({ server: e.server, tool: e.tool, mode: e.mode })),
    maxCallsPerRun: options.policy.maxCallsPerRun,
    maxResultBytes: options.policy.maxResultBytes,
  };
  const validators = createValidatorCache();
  const toolCache = new Map<string, Promise<McpTool[]>>();
  let seq = 0;

  const listTools = (server: string): Promise<McpTool[]> => {
    let p = toolCache.get(server);
    if (p === undefined) {
      p = backend.listTools(server);
      toolCache.set(server, p);
      // Do not cache failures.
      p.catch(() => toolCache.delete(server));
    }
    return p;
  };

  return {
    async call(server, tool, args) {
      const startedAt = new Date();
      const t0 = performance.now();
      seq += 1;

      let argsHash: string;
      let hashable = true;
      try {
        argsHash = sha256Hex(canonicalJson(args));
      } catch {
        hashable = false;
        argsHash = sha256Hex("<unserializable>");
      }

      const rec: CallRecord = {
        runId,
        seq,
        server,
        tool,
        argsHash,
        decision: "allow",
        durationMs: 0,
        resultBytes: 0,
        truncated: false,
        startedAt: startedAt.toISOString(),
        ok: false,
      };
      const finish = async (): Promise<void> => {
        rec.durationMs = Math.round(performance.now() - t0);
        await audit.record(rec);
      };
      const fail = async (
        decision: "deny" | "approval_denied",
        reason: string,
        err: Error,
      ): Promise<never> => {
        rec.decision = decision;
        rec.reason = reason;
        await finish();
        throw err;
      };

      // a. budget (every attempt counts)
      if (seq > policy.maxCallsPerRun) {
        return fail("deny", "call budget exceeded", new BudgetExceededError(
          `Call budget of ${policy.maxCallsPerRun} exceeded`,
        ));
      }

      // b. policy
      const verdict = evaluate(policy, server, tool);
      if (verdict.decision === "deny" || verdict.mode === undefined) {
        const reason = verdict.reason ?? "denied by policy";
        return fail("deny", reason, new PolicyDeniedError(
          `Call to ${server}/${tool} denied: ${reason}`,
        ));
      }

      // c. schema + validation
      let tools: McpTool[];
      try {
        tools = await listTools(server);
      } catch (err) {
        rec.reason = errorMessage(err);
        await finish();
        throw new BackendError(rec.reason);
      }
      const def = tools.find((t) => t.name === tool);
      let invalid: string | undefined;
      if (def === undefined) invalid = "tool not found in server tool list";
      else if (!hashable) invalid = "args are not serializable JSON";
      else {
        const res = validators.validate(server, tool, def.inputSchema, args);
        if (!res.ok) invalid = res.reason;
      }
      if (invalid !== undefined) {
        return fail("deny", invalid, new ArgsInvalidError(
          `Call to ${server}/${tool} rejected: ${invalid}`,
        ));
      }

      // d. approval for writes
      if (verdict.mode === "write") {
        let approved = false;
        let reason = "approval refused";
        try {
          approved = (await approve({ server, tool, mode: "write", args })) === true;
        } catch (err) {
          reason = `approval failed: ${errorMessage(err)}`;
        }
        if (!approved) {
          return fail("approval_denied", reason, new ApprovalDeniedError(
            `Call to ${server}/${tool} not approved`,
          ));
        }
      }

      // e. backend call
      let result: unknown;
      let serialized: string;
      try {
        result = await backend.callTool(server, tool, args);
        serialized = JSON.stringify(result) ?? "null";
      } catch (err) {
        rec.reason = errorMessage(err);
        await finish();
        throw new BackendError(rec.reason);
      }
      const bytes = Buffer.byteLength(serialized, "utf8");
      rec.resultBytes = bytes;
      rec.ok = true;
      let out: unknown = result;
      if (bytes > policy.maxResultBytes) {
        rec.truncated = true;
        const truncated: TruncatedResult = {
          truncated: true,
          originalBytes: bytes,
          value: utf8Prefix(serialized, policy.maxResultBytes),
        };
        out = truncated;
      }
      await finish();
      return out;
    },
  };
}
