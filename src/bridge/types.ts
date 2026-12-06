import type { McpTool } from "../codegen/types.js";

export type { McpTool };

/** The only thing the bridge knows about MCP servers. */
export interface McpBackend {
  listTools(server: string): Promise<McpTool[]>;
  callTool(server: string, tool: string, args: unknown): Promise<unknown>;
}

export type Decision = "allow" | "deny" | "approval_denied";
export type ToolMode = "read" | "write";

export interface CallRecord {
  runId: string;
  seq: number;
  server: string;
  tool: string;
  /** sha256 (hex) of the canonical JSON of args. */
  argsHash: string;
  decision: Decision;
  reason?: string;
  durationMs: number;
  /** Bytes of the serialized backend result before any truncation. */
  resultBytes: number;
  truncated: boolean;
  /** ISO 8601 timestamp. */
  startedAt: string;
  ok: boolean;
}

export interface Policy {
  allow: Array<{ server: string; tool: string; mode: ToolMode }>;
  maxCallsPerRun: number;
  maxResultBytes: number;
}

/** Called only for tools with mode "write". */
export type ApprovalFn = (call: {
  server: string;
  tool: string;
  mode: ToolMode;
  args: unknown;
}) => Promise<boolean>;

export interface TruncatedResult {
  truncated: true;
  originalBytes: number;
  value: string;
}
