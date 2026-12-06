import { mkdtemp, readdir, rm, symlink, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { writeGeneratedFiles } from "../../src/codegen/index.js";

const file = { path: "servers/fs/index.ts", contents: "x" };

describe("writeGeneratedFiles symlink refusal (Phase 1 fix)", () => {
  it("refuses a symlinked subdirectory pointing outside, writing nothing outside", async () => {
    const base = await mkdtemp(path.join(tmpdir(), "symlink-"));
    try {
      const outDir = path.join(base, "out");
      const outside = path.join(base, "outside");
      await mkdir(outDir);
      await mkdir(outside);
      await symlink(outside, path.join(outDir, "servers"));
      await expect(writeGeneratedFiles([file], outDir)).rejects.toThrow(/symlink/);
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("refuses when outDir itself is a symlink", async () => {
    const base = await mkdtemp(path.join(tmpdir(), "symlink-"));
    try {
      const outside = path.join(base, "outside");
      const outDir = path.join(base, "out");
      await mkdir(outside);
      await symlink(outside, outDir);
      await expect(writeGeneratedFiles([file], outDir)).rejects.toThrow(/symlink/);
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("refuses a symlinked target file", async () => {
    const base = await mkdtemp(path.join(tmpdir(), "symlink-"));
    try {
      const outDir = path.join(base, "out");
      const outside = path.join(base, "outside");
      await mkdir(path.join(outDir, "servers/fs"), { recursive: true });
      await mkdir(outside);
      await symlink(path.join(outside, "victim"), path.join(outDir, "servers/fs/index.ts"));
      await expect(writeGeneratedFiles([file], outDir)).rejects.toThrow(/symlink/);
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
