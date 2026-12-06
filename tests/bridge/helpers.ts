import { vi } from "vitest";
import { createBridge, MemoryAuditSink } from "../../src/bridge/index.js";
import type { McpBackend, Policy } from "../../src/bridge/index.js";
import type { McpTool } from "../../src/codegen/index.js";

export const readFileTool: McpTool = {
  name: "read_file",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string" }, limit: { type: "integer" } },
    required: ["path"],
    additionalProperties: false,
  },
};
export const writeFileTool: McpTool = {
  name: "write_file",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string" }, content: { type: "string" } },
    required: ["path", "content"],
    additionalProperties: false,
  },
};

export function setup(
  opts: {
    policy?: Partial<Policy>;
    tools?: McpTool[];
    result?: unknown;
    callTool?: McpBackend["callTool"];
    approve?: boolean;
  } = {},
) {
  const backend = {
    listTools: vi.fn(async () => opts.tools ?? [readFileTool, writeFileTool]),
    callTool: vi.fn(opts.callTool ?? (async () => opts.result ?? { ok: 1 })),
  };
  const approve = vi.fn(async () => opts.approve ?? true);
  const audit = new MemoryAuditSink();
  const policy: Policy = {
    allow: [
      { server: "fs", tool: "read_file", mode: "read" },
      { server: "fs", tool: "write_file", mode: "write" },
    ],
    maxCallsPerRun: 100,
    maxResultBytes: 10_000,
    ...opts.policy,
  };
  const bridge = createBridge({ backend, policy, approve, audit, runId: "run-1" });
  return { backend, approve, audit, bridge, policy };
}
