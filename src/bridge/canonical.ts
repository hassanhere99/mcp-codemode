import { createHash } from "node:crypto";

/** Deterministic JSON: object keys sorted by code unit. Throws on unsupported values. */
export function canonicalJson(value: unknown): string {
  const seen = new Set<object>();
  const walk = (v: unknown): string => {
    if (v === null) return "null";
    switch (typeof v) {
      case "string":
      case "boolean":
        return JSON.stringify(v);
      case "number":
        if (!Number.isFinite(v)) throw new TypeError("non-finite number");
        return JSON.stringify(v);
      case "object": {
        if (seen.has(v)) throw new TypeError("circular structure");
        seen.add(v);
        let out: string;
        if (Array.isArray(v)) {
          out = `[${v.map((x) => walk(x === undefined ? null : x)).join(",")}]`;
        } else {
          const keys = Object.keys(v).sort();
          const parts: string[] = [];
          for (const k of keys) {
            const x = (v as Record<string, unknown>)[k];
            if (x === undefined) continue;
            parts.push(`${JSON.stringify(k)}:${walk(x)}`);
          }
          out = `{${parts.join(",")}}`;
        }
        seen.delete(v);
        return out;
      }
      default:
        throw new TypeError(`unsupported value of type ${typeof v}`);
    }
  };
  return walk(value);
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}
