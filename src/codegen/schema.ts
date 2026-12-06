import { compile } from "json-schema-to-typescript";
import type { JSONSchema } from "./types.js";

/**
 * Keywords outside the supported subset. A schema using any of them (at any
 * depth) makes the whole tool input fall back to `unknown`. `tsType` and
 * `tsEnumNames` are json-schema-to-typescript extensions that splice raw text
 * into the output, so a hostile server must never be allowed to use them.
 */
const UNSUPPORTED_KEYWORDS = [
  "$ref",
  "$dynamicRef",
  "anyOf",
  "oneOf",
  "allOf",
  "not",
  "if",
  "then",
  "else",
  "patternProperties",
  "dependentSchemas",
  "dependencies",
  "tsType",
  "tsEnumNames",
] as const;

/** Returns the first unsupported construct found, or undefined if supported. */
export function findUnsupported(schema: unknown, atRoot = true): string | undefined {
  if (Array.isArray(schema)) {
    for (const item of schema) {
      const found = findUnsupported(item, false);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof schema !== "object" || schema === null) return undefined;
  const obj = schema as Record<string, unknown>;
  if (atRoot && obj["type"] !== "object") {
    return 'root schema is not of type "object"';
  }
  for (const key of Object.keys(obj)) {
    // Skip property names / enum values: only schema positions matter.
    if ((UNSUPPORTED_KEYWORDS as readonly string[]).includes(key)) {
      return `keyword "${key}"`;
    }
  }
  for (const [key, value] of Object.entries(obj)) {
    if (key === "enum" || key === "const" || key === "default" || key === "examples") continue;
    if (key === "properties" && typeof value === "object" && value !== null) {
      for (const sub of Object.values(value as Record<string, unknown>)) {
        const found = findUnsupported(sub, false);
        if (found) return found;
      }
      continue;
    }
    const found = findUnsupported(value, false);
    if (found) return found;
  }
  return undefined;
}

/** Deep copy without `title` keys, so output names come only from us. */
function stripTitles(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripTitles);
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "title" && typeof v === "string") continue;
    out[k] = stripTitles(v);
  }
  return out;
}

export interface InputTypeResult {
  /** TypeScript declaration(s) for the input type, newline-terminated. */
  declaration: string;
  /** Set when the type fell back to `unknown`; explains why. */
  fallbackReason?: string;
}

export async function generateInputType(
  schema: JSONSchema,
  typeName: string,
): Promise<InputTypeResult> {
  const reason = findUnsupported(schema);
  if (reason !== undefined) {
    return {
      declaration: `export type ${typeName} = unknown;\n`,
      fallbackReason: reason,
    };
  }
  const declaration = await compile(stripTitles(schema) as JSONSchema, typeName, {
    bannerComment: "",
    format: true,
    // Never resolve external references (files or network) from server data.
    $refOptions: { resolve: { file: false, http: false, external: false } },
  });
  return { declaration };
}
