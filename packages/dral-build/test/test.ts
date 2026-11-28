import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  compareDirectories,
  fixtureNames,
  listFiles,
} from "directory-snapshot";
import { build } from "../src/index.ts";

const fixturesDir = resolve(import.meta.dirname, "../test-fixtures");

describe("dral-build fixtures", async () => {
  const fixtures = await fixtureNames(fixturesDir, ["input", "expected"]);
  test("fixtures exist", () => assert.notEqual(fixtures.length, 0));

  for (const fixtureName of fixtures) {
    test(`fixture: ${fixtureName}`, async () => {
      const fixtureDir = join(fixturesDir, fixtureName);
      const outputDir = join(fixtureDir, "output");
      const expectedDir = join(fixtureDir, "expected");
      await rm(outputDir, { recursive: true, force: true });

      const result = await build({
        packageDir: join(fixtureDir, "input"),
        outDir: outputDir,
      });

      assert.equal(result.outDir, outputDir);
      // Every compiled file has its source map
      const maps = (await listFiles(expectedDir)).filter((file) =>
        file.endsWith(".map"),
      );
      assert.equal(result.filesCompiled, maps.length);
      const diff = await compareDirectories(outputDir, expectedDir);
      assert.equal(
        diff,
        null,
        `Snapshot mismatch for ${fixtureName}:\n${diff}`,
      );
    });
  }
});
