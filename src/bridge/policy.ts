import type { Decision, Policy, ToolMode } from "./types.js";

const SEP = "\u0000";

export interface Evaluation {
  decision: Extract<Decision, "allow" | "deny">;
  mode?: ToolMode;
  reason?: string;
}

/** Deny by default; exact (server, tool) matches only. */
export function evaluate(policy: Policy, server: string, tool: string): Evaluation {
  // The separator is NUL, so a name containing NUL could forge a collision.
  if (server.includes(SEP) || tool.includes(SEP)) {
    return { decision: "deny", reason: "invalid name" };
  }
  const table = new Map<string, ToolMode>();
  for (const entry of policy.allow) {
    const key = entry.server + SEP + entry.tool;
    // If an entry is listed twice, the stricter mode (write) wins.
    if (table.get(key) !== "write") table.set(key, entry.mode);
  }
  const mode = table.get(server + SEP + tool);
  if (mode === undefined) {
    return { decision: "deny", reason: "tool not in allow list" };
  }
  return { decision: "allow", mode };
}
