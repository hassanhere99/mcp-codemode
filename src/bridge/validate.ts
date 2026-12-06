import { Ajv } from "ajv";
import type { ValidateFunction } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import { canonicalJson } from "./canonical.js";
import type { JSONSchema } from "../codegen/types.js";

const options = {
  strict: true,
  allErrors: false,
  coerceTypes: false,
  removeAdditional: false,
} as const;

export type ValidationResult = { ok: true } | { ok: false; reason: string };

type Entry = { validate: ValidateFunction } | { error: string };

export interface ValidatorCache {
  validate(server: string, tool: string, schema: JSONSchema, args: unknown): ValidationResult;
}

/** Compiles lazily and caches per (server, tool, canonical schema). Compile failures are cached and always deny. */
export function createValidatorCache(): ValidatorCache {
  // Ajv instances are created lazily; Ajv2020 is the default, draft-07 schemas use Ajv.
  let ajv2020: Ajv2020 | undefined;
  let ajv7: Ajv | undefined;
  const cache = new Map<string, Entry>();

  const compile = (schema: JSONSchema): Entry => {
    try {
      const declared = schema["$schema"];
      if (typeof declared === "string" && declared.includes("draft-07")) {
        ajv7 ??= new Ajv(options);
        return { validate: ajv7.compile(schema) };
      }
      ajv2020 ??= new Ajv2020(options);
      return { validate: ajv2020.compile(schema) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };

  return {
    validate(server, tool, schema, args) {
      let key: string;
      try {
        key = [server, tool, canonicalJson(schema)].join("\u0000");
      } catch {
        return { ok: false, reason: "input schema is not valid JSON" };
      }
      let entry = cache.get(key);
      if (entry === undefined) {
        entry = compile(schema);
        cache.set(key, entry);
      }
      if ("error" in entry) {
        return { ok: false, reason: `input schema failed to compile: ${entry.error}` };
      }
      if (entry.validate(args)) return { ok: true };
      const first = entry.validate.errors?.[0];
      const where = first?.instancePath ? first.instancePath : "(root)";
      return { ok: false, reason: `invalid args at ${where}: ${first?.message ?? "validation failed"}` };
    },
  };
}
