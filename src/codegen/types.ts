/** A JSON Schema document, kept intentionally loose; codegen narrows as needed. */
export type JSONSchema = { [key: string]: unknown };

/** One entry of an MCP `tools/list` result. */
export interface McpTool {
  name: string;
  description?: string;
  inputSchema: JSONSchema;
}

/** The MCP `tools/list` result shape. */
export interface ListToolsResult {
  tools: McpTool[];
}

export interface GenerateOptions {
  /** Must match `^[a-z][a-z0-9-]*$`. */
  serverName: string;
  tools: McpTool[];
  /** Destination directory; only used by `writeGeneratedFiles`. */
  outDir: string;
}

/** A file to be written, with a path relative to outDir. */
export interface GeneratedFile {
  path: string;
  contents: string;
}
