import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ApprovalDeniedError,
  ArgsInvalidError,
  BackendError,
  BudgetExceededError,
  JsonlAuditSink,
  PolicyDeniedError,
  evaluate,
} from "../../src/bridge/index.js";
import type { CallRecord } from "../../src/bridge/index.js";
import { setup } from "./helpers.js";

describe("deny by default", () => {
  it("denies unknown server and unknown tool without touching the backend", async () => {
    const { bridge, backend, audit } = setup();
    await expect(bridge.call("other", "read_file", { path: "a" })).rejects.toBeInstanceOf(
      PolicyDeniedError,
    );
    await expect(bridge.call("fs", "delete_all", {})).rejects.toBeInstanceOf(PolicyDeniedError);
    expect(backend.callTool).not.toHaveBeenCalled();
    expect(backend.listTools).not.toHaveBeenCalled();
    expect(audit.records.map((r) => r.decision)).toEqual(["deny", "deny"]);
  });

  it("empty allow list denies everything", () => {
    const p = { allow: [], maxCallsPerRun: 1, maxResultBytes: 1 };
    expect(evaluate(p, "fs", "read_file").decision).toBe("deny");
  });
});

describe("exact match only", () => {
  it("does not allow near-miss names", async () => {
    const { bridge, backend } = setup({
      policy: { allow: [{ server: "fs", tool: "read_file", mode: "read" }] },
    });
    for (const name of ["read_file2", "read_files", "read_file\u0000x", "READ_FILE", "read_*"]) {
      await expect(bridge.call("fs", name, { path: "a" })).rejects.toBeInstanceOf(
        PolicyDeniedError,
      );
    }
    expect(backend.callTool).not.toHaveBeenCalled();
  });

  it("separator cannot be forged across server/tool", () => {
    const p = {
      allow: [{ server: "a", tool: "b\u0000c", mode: "read" as const }],
      maxCallsPerRun: 1,
      maxResultBytes: 1,
    };
    expect(evaluate(p, "a\u0000b", "c").decision).toBe("deny");
    // Names containing the separator are rejected outright, even if listed.
    expect(evaluate(p, "a", "b\u0000c").decision).toBe("deny");
  });
});

describe("args validation", () => {
  it.each([
    ["missing required field", {}],
    ["wrong type", { path: 5 }],
    ["extra property", { path: "a", extra: true }],
    ["no coercion", { path: "a", limit: "3" }],
  ])("denies %s", async (_n, args) => {
    const { bridge, backend, audit } = setup();
    await expect(bridge.call("fs", "read_file", args)).rejects.toBeInstanceOf(ArgsInvalidError);
    expect(backend.callTool).not.toHaveBeenCalled();
    expect(audit.records).toHaveLength(1);
    expect(audit.records[0]).toMatchObject({ decision: "deny", ok: false });
    expect(audit.records[0]!.reason).toBeTruthy();
  });

  it("does not mutate args", async () => {
    const { bridge, backend } = setup();
    const args = { path: "a" };
    await bridge.call("fs", "read_file", args);
    expect(backend.callTool).toHaveBeenCalledWith("fs", "read_file", { path: "a" });
  });

  it("denies when the schema fails to compile", async () => {
    const { bridge, backend, audit } = setup({
      tools: [
        { name: "read_file", inputSchema: { type: "object", properties: { x: { type: "bogus" } } } },
      ],
    });
    await expect(bridge.call("fs", "read_file", {})).rejects.toBeInstanceOf(ArgsInvalidError);
    expect(backend.callTool).not.toHaveBeenCalled();
    expect(audit.records[0]!.reason).toMatch(/compile/);
  });

  it("denies unknown keywords under strict mode", async () => {
    const { bridge, backend } = setup({
      tools: [{ name: "read_file", inputSchema: { type: "object", frobnicate: 1 } }],
    });
    await expect(bridge.call("fs", "read_file", {})).rejects.toBeInstanceOf(ArgsInvalidError);
    expect(backend.callTool).not.toHaveBeenCalled();
  });

  it("denies a tool missing from the server's tool list", async () => {
    const { bridge, backend } = setup({ tools: [] });
    await expect(bridge.call("fs", "read_file", { path: "a" })).rejects.toBeInstanceOf(
      ArgsInvalidError,
    );
    expect(backend.callTool).not.toHaveBeenCalled();
  });

  it("caches listTools per server", async () => {
    const { bridge, backend } = setup();
    await bridge.call("fs", "read_file", { path: "a" });
    await bridge.call("fs", "read_file", { path: "b" });
    expect(backend.listTools).toHaveBeenCalledTimes(1);
  });
});

describe("write mode approval", () => {
  it("proceeds when approved", async () => {
    const { bridge, backend, approve } = setup({ approve: true });
    await bridge.call("fs", "write_file", { path: "a", content: "x" });
    expect(approve).toHaveBeenCalledWith({
      server: "fs",
      tool: "write_file",
      mode: "write",
      args: { path: "a", content: "x" },
    });
    expect(backend.callTool).toHaveBeenCalledTimes(1);
  });

  it("throws and skips the backend when refused", async () => {
    const { bridge, backend, audit } = setup({ approve: false });
    await expect(
      bridge.call("fs", "write_file", { path: "a", content: "x" }),
    ).rejects.toBeInstanceOf(ApprovalDeniedError);
    expect(backend.callTool).not.toHaveBeenCalled();
    expect(audit.records).toHaveLength(1);
    expect(audit.records[0]).toMatchObject({ decision: "approval_denied", ok: false });
  });

  it("read mode never calls approve", async () => {
    const { bridge, approve } = setup();
    await bridge.call("fs", "read_file", { path: "a" });
    expect(approve).not.toHaveBeenCalled();
  });
});

describe("budget", () => {
  it("throws on the (max+1)th attempt", async () => {
    const { bridge, backend, audit } = setup({ policy: { maxCallsPerRun: 2 } });
    await bridge.call("fs", "read_file", { path: "a" });
    await bridge.call("fs", "read_file", { path: "b" });
    await expect(bridge.call("fs", "read_file", { path: "c" })).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    expect(backend.callTool).toHaveBeenCalledTimes(2);
    expect(audit.records).toHaveLength(3);
  });

  it("counts denied attempts", async () => {
    const { bridge, backend } = setup({ policy: { maxCallsPerRun: 2 } });
    await expect(bridge.call("x", "y", {})).rejects.toBeInstanceOf(PolicyDeniedError);
    await expect(bridge.call("fs", "read_file", {})).rejects.toBeInstanceOf(ArgsInvalidError);
    await expect(bridge.call("fs", "read_file", { path: "a" })).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    expect(backend.callTool).not.toHaveBeenCalled();
  });
});

describe("truncation", () => {
  it("bounds oversized results", async () => {
    const big = { data: "é".repeat(5000) };
    const { bridge, audit } = setup({ policy: { maxResultBytes: 100 }, result: big });
    const out = (await bridge.call("fs", "read_file", { path: "a" })) as {
      truncated: boolean;
      originalBytes: number;
      value: string;
    };
    const full = JSON.stringify(big);
    expect(out.truncated).toBe(true);
    expect(out.originalBytes).toBe(Buffer.byteLength(full));
    expect(Buffer.byteLength(out.value)).toBeLessThanOrEqual(100);
    expect(full.startsWith(out.value)).toBe(true);
    expect(audit.records[0]).toMatchObject({
      truncated: true,
      ok: true,
      resultBytes: out.originalBytes,
    });
  });

  it("returns small results untouched", async () => {
    const { bridge, audit } = setup({ result: { a: 1 } });
    expect(await bridge.call("fs", "read_file", { path: "a" })).toEqual({ a: 1 });
    expect(audit.records[0]).toMatchObject({ truncated: false, ok: true });
  });
});

describe("audit", () => {
  it("writes exactly one well-formed record per attempt", async () => {
    const { bridge, audit } = setup({
      callTool: async (_s, tool) => {
        if (tool === "write_file") throw new Error("disk full");
        return { ok: 1 };
      },
    });
    await bridge.call("fs", "read_file", { path: "a", limit: 1 });
    await bridge.call("fs", "read_file", { limit: 1, path: "a" });
    await expect(bridge.call("nope", "x", {})).rejects.toBeInstanceOf(PolicyDeniedError);
    await expect(
      bridge.call("fs", "write_file", { path: "a", content: "x" }),
    ).rejects.toBeInstanceOf(BackendError);

    const recs = audit.records;
    expect(recs).toHaveLength(4);
    expect(recs.map((r) => r.seq)).toEqual([1, 2, 3, 4]);
    expect(recs.map((r) => r.decision)).toEqual(["allow", "allow", "deny", "allow"]);
    expect(recs.map((r) => r.ok)).toEqual([true, true, false, false]);
    for (const r of recs) {
      expect(r.runId).toBe("run-1");
      expect(r.argsHash).toMatch(/^[0-9a-f]{64}$/);
      expect(new Date(r.startedAt).toISOString()).toBe(r.startedAt);
      expect(r.durationMs).toBeGreaterThanOrEqual(0);
    }
    // argsHash is stable under key order.
    expect(recs[0]!.argsHash).toBe(recs[1]!.argsHash);
    expect(recs[0]!.argsHash).not.toBe(recs[3]!.argsHash);
    expect(recs[3]!.reason).toBe("disk full");
    expect(JSON.stringify(recs[3])).not.toMatch(/stack|\bat .*\(/);
  });

  it("backend errors surface as message-only BackendError", async () => {
    const secret = new Error("boom");
    (secret as unknown as Record<string, unknown>)["token"] = "s3cret";
    const { bridge } = setup({
      callTool: async () => {
        throw secret;
      },
    });
    const err = await bridge.call("fs", "read_file", { path: "a" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BackendError);
    expect((err as Error).message).toBe("boom");
    expect((err as Error).cause).toBeUndefined();
    expect(JSON.stringify(err)).not.toContain("s3cret");
  });

  it("records a backend failure while fetching the schema", async () => {
    const { bridge, backend, audit } = setup();
    backend.listTools.mockRejectedValueOnce(new Error("down"));
    await expect(bridge.call("fs", "read_file", { path: "a" })).rejects.toBeInstanceOf(
      BackendError,
    );
    expect(audit.records).toHaveLength(1);
    expect(audit.records[0]).toMatchObject({ ok: false, reason: "down" });
  });
});

describe("JsonlAuditSink", () => {
  const rec = (seq: number): CallRecord => ({
    runId: "r",
    seq,
    server: "fs",
    tool: "read_file",
    argsHash: "0".repeat(64),
    decision: "allow",
    durationMs: 1,
    resultBytes: 2,
    truncated: false,
    startedAt: new Date(0).toISOString(),
    ok: true,
  });

  it("writes valid JSON lines, appends across runs, mode 0600", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "audit-"));
    try {
      const file = path.join(dir, "audit.jsonl");
      const a = new JsonlAuditSink(file);
      await Promise.all([a.record(rec(1)), a.record(rec(2))]);
      const b = new JsonlAuditSink(file);
      await b.record(rec(3));
      const lines = (await readFile(file, "utf8")).split("\n");
      expect(lines.at(-1)).toBe("");
      const parsed = lines.slice(0, -1).map((l) => JSON.parse(l) as CallRecord);
      expect(parsed.map((r) => r.seq)).toEqual([1, 2, 3]);
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
