import { mkdtemp, readFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { generateServerModules, writeGeneratedFiles } from "../../src/codegen/index.js";
import type { McpTool } from "../../src/codegen/index.js";
import filesystem from "../fixtures/filesystem.json" with { type: "json" };
import tracker from "../fixtures/tracker.json" with { type: "json" };

const fixtures = { filesystem, tracker } as unknown as Record<
  string,
  { serverName: string; tools: McpTool[] }
>;
const outDir = "/unused";

function tool(name: string): McpTool {
  return { name, inputSchema: { type: "object", properties: {} } };
}

describe("golden files", () => {
  for (const [name, fixture] of Object.entries(fixtures)) {
    it(`matches golden output for ${name}`, async () => {
      const files = await generateServerModules({ ...fixture, outDir });
      for (const file of files) {
        await expect(file.contents).toMatchFileSnapshot(
          `../fixtures/golden/${file.path}.golden`,
        );
      }
    });
  }

  it("falls back to unknown for unsupported schemas, with a comment", async () => {
    const files = await generateServerModules({ ...fixtures["tracker"]!, outDir });
    const search = files.find((f) => f.path.endsWith("/search.ts"))!;
    expect(search.contents).toContain("export type SearchInput = unknown;");
    expect(search.contents).toContain("falls back to `unknown`");
    const hostile = files.find((f) => f.path.endsWith("/hostile.ts"))!;
    expect(hostile.contents).not.toContain("node:fs");
  });

  it("emits one module per tool plus index and manifest, sorted by name", async () => {
    const files = await generateServerModules({ ...fixtures["filesystem"]!, outDir });
    expect(files.map((f) => f.path)).toEqual([
      "servers/filesystem/list_dir.ts",
      "servers/filesystem/read_file.ts",
      "servers/filesystem/write_file.ts",
      "servers/filesystem/index.ts",
      "servers/filesystem/_manifest.json",
    ]);
    const manifest = JSON.parse(files.at(-1)!.contents) as {
      tools: { name: string; description: string }[];
    };
    expect(manifest.tools.map((t) => t.name)).toEqual(["list_dir", "read_file", "write_file"]);
    const read = files.find((f) => f.path.endsWith("/read_file.ts"))!;
    expect(read.contents).toContain(
      'return callTool("filesystem", "read_file", args);',
    );
    expect(read.contents).not.toMatch(/https?:|token|password|secret/i);
  });
});

describe("determinism", () => {
  it("generates byte-identical output regardless of input order", async () => {
    const fx = fixtures["tracker"]!;
    const a = await generateServerModules({ ...fx, outDir });
    const b = await generateServerModules({ ...fx, tools: [...fx.tools].reverse(), outDir });
    expect(b).toEqual(a);
    const c = await generateServerModules({ ...fx, outDir });
    expect(JSON.stringify(c)).toBe(JSON.stringify(a));
  });
});

describe("name validation", () => {
  const gen = (serverName: string, tools: McpTool[]) =>
    generateServerModules({ serverName, tools, outDir });

  it.each(["../evil", "a/b", "a\\b", "..", "x..y", "/abs", "..\\..\\evil", "a/../../b"])(
    "rejects tool name %j",
    async (name) => {
      await expect(gen("srv", [tool(name)])).rejects.toThrow(/Invalid tool name/);
    },
  );

  it.each(["", "has space", "semi;colon", "quo\"te", "nul\0", ".hidden"])(
    "rejects unsafe tool name %j",
    async (name) => {
      await expect(gen("srv", [tool(name)])).rejects.toThrow(/Invalid tool name/);
    },
  );

  it.each(["Upper", "1abc", "-x", "a_b", "a.b", "", "a b", "../x", "x/y", "é"])(
    "rejects server name %j",
    async (name) => {
      await expect(gen(name, [tool("t")])).rejects.toThrow(/Invalid server name/);
    },
  );

  it("rejects the reserved module name index", async () => {
    await expect(gen("srv", [tool("index")])).rejects.toThrow(/reserved/);
  });

  it("rejects duplicate and colliding tools", async () => {
    await expect(gen("srv", [tool("a"), tool("a")])).rejects.toThrow(/Duplicate/);
    await expect(gen("srv", [tool("Foo"), tool("foo")])).rejects.toThrow(/collides/);
    await expect(gen("srv", [tool("get_x"), tool("get-x")])).rejects.toThrow(/function name/);
  });

  it("produces valid identifiers for awkward names", async () => {
    const files = await gen("srv", [tool("delete"), tool("3d-model"), tool("get.thing")]);
    const text = files.map((f) => f.contents).join("\n");
    expect(text).toContain("export async function delete_(");
    expect(text).toContain("export async function _3dModel(");
    expect(text).toContain("export async function getThing(");
  });
});

describe("writeGeneratedFiles", () => {
  it("writes files under outDir", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "codegen-"));
    try {
      const files = await generateServerModules({ ...fixtures["filesystem"]!, outDir: dir });
      await writeGeneratedFiles(files, dir);
      expect((await readdir(path.join(dir, "servers/filesystem"))).sort()).toEqual([
        "_manifest.json",
        "index.ts",
        "list_dir.ts",
        "read_file.ts",
        "write_file.ts",
      ]);
      expect(await readFile(path.join(dir, "servers/filesystem/index.ts"), "utf8")).toBe(
        files.find((f) => f.path.endsWith("/index.ts"))!.contents,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses paths that escape outDir", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "codegen-"));
    try {
      for (const p of ["../escape.ts", "servers/../../escape.ts", "/tmp/abs.ts"]) {
        await expect(writeGeneratedFiles([{ path: p, contents: "x" }], dir)).rejects.toThrow(
          /outside outDir/,
        );
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
