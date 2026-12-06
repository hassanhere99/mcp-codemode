/**
 * Type-only stub of the host bridge that generated modules import.
 *
 * Generated code contains no credentials or endpoints: it only names the
 * server and tool and hands the arguments to the host. The real implementation
 * is provided by the host at execution time (a later phase).
 */
export declare function callTool(
  server: string,
  tool: string,
  args: unknown,
): Promise<unknown>;
