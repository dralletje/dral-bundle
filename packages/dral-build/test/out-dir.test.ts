import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { build } from "../src/index.ts";

describe("the output folder", () => {
  it("may not be the package folder or a folder above it, which the build would empty", async () => {
    const packageDir = await mkdtemp(join(tmpdir(), "dral-build-out-dir-"));
    await writeFile(
      join(packageDir, "package.json"),
      JSON.stringify({ name: "x", type: "module", main: "index.js" }),
    );
    await writeFile(join(packageDir, "index.js"), "export {};\n");
    try {
      for (const outDir of [
        packageDir,
        `${packageDir}/`,
        dirname(packageDir),
        join(packageDir, "sub", ".."),
      ]) {
        await assert.rejects(
          build({ packageDir, outDir }),
          /holds the package .*that would delete the package/,
          outDir,
        );
      }
      await access(join(packageDir, "package.json"));

      await build({ packageDir, outDir: join(packageDir, "out") });
      await build({ packageDir, outDir: `${packageDir}-out` });
      await access(join(`${packageDir}-out`, "package.json"));
    } finally {
      await rm(packageDir, { recursive: true, force: true });
      await rm(`${packageDir}-out`, { recursive: true, force: true });
    }
  });
});
