/** Name validation and sanitization. These checks are security-relevant. */

const SERVER_NAME_RE = /^[a-z][a-z0-9-]*$/;
const TOOL_NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** Module file names that tool modules must not shadow. */
const RESERVED_MODULE_NAMES = new Set(["index"]);

const RESERVED_WORDS = new Set([
  "break", "case", "catch", "class", "const", "continue", "debugger",
  "default", "delete", "do", "else", "enum", "export", "extends", "false",
  "finally", "for", "function", "if", "import", "in", "instanceof", "new",
  "null", "return", "super", "switch", "this", "throw", "true", "try",
  "typeof", "var", "void", "while", "with", "yield", "let", "static",
  "implements", "interface", "package", "private", "protected", "public",
  "await", "async", "arguments", "eval", "undefined",
]);

export function assertValidServerName(serverName: string): void {
  if (typeof serverName !== "string" || !SERVER_NAME_RE.test(serverName)) {
    throw new Error(
      `Invalid server name ${JSON.stringify(serverName)}: must match ${SERVER_NAME_RE.source}`,
    );
  }
}

/**
 * Tool names become file names, so anything that could escape the server
 * directory is rejected outright rather than sanitized.
 */
export function assertValidToolName(name: string): void {
  if (typeof name !== "string" || name.length === 0) {
    throw new Error("Invalid tool name: must be a non-empty string");
  }
  if (name.includes("/") || name.includes("\\") || name.includes("..")) {
    throw new Error(
      `Invalid tool name ${JSON.stringify(name)}: path separators and ".." are not allowed`,
    );
  }
  if (!TOOL_NAME_RE.test(name)) {
    throw new Error(
      `Invalid tool name ${JSON.stringify(name)}: must match ${TOOL_NAME_RE.source}`,
    );
  }
  if (RESERVED_MODULE_NAMES.has(name.toLowerCase())) {
    throw new Error(`Invalid tool name ${JSON.stringify(name)}: reserved module name`);
  }
}

function words(name: string): string[] {
  return name.split(/[^A-Za-z0-9]+/).filter((w) => w.length > 0);
}

/** `read_file` -> `readFile`; always a valid, non-reserved TS identifier. */
export function toFunctionName(toolName: string): string {
  const parts = words(toolName);
  let id = parts
    .map((w, i) =>
      i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1),
    )
    .join("");
  if (id === "") id = "tool";
  if (/^[0-9]/.test(id)) id = `_${id}`;
  if (RESERVED_WORDS.has(id)) id = `${id}_`;
  return id;
}

/** `readFile` -> `ReadFileInput` */
export function toInputTypeName(functionName: string): string {
  const base = functionName.replace(/^_+/, "").replace(/_+$/, "");
  return `${base.charAt(0).toUpperCase()}${base.slice(1)}Input`;
}
