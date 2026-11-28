import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  compareDirectories,
  fixtureNames,
  listFiles,
} from "directory-snapshot";
import { bundle } from "../src/index.ts";

const fixturesDir = resolve(import.meta.dirname, "../test-fixtures");

describe("dral-bundle", async () => {
  const fixtures = await fixtureNames(fixturesDir, ["input", "expected"]);

  if (fixtures.length === 0) {
    test("no fixtures found", () => {
      assert.fail("No test fixtures found in test-fixtures/");
    });
  } else {
    for (const fixtureName of fixtures) {
      test(`fixture: ${fixtureName}`, async () => {
        const fixtureDir = join(fixturesDir, fixtureName);
        const inputDir = join(fixtureDir, "input");
        const outputDir = join(fixtureDir, "output");
        const expectedDir = join(fixtureDir, "expected");

        await rm(outputDir, { recursive: true, force: true });

        // A workspace fixture names its package in input/target; otherwise input/ is the package
        let packageDir: string;
        try {
          const targetFile = await readFile(join(inputDir, "target"), "utf-8");
          packageDir = join(inputDir, targetFile.trim());
        } catch {
          packageDir = inputDir;
        }

        const result = await bundle({ packageDir, outDir: outputDir });

        assert.strictEqual(
          result.outDir,
          outputDir,
          "Should return correct outDir",
        );
        // Every compiled file, vendored ones included, has its source map
        const maps = (await listFiles(expectedDir)).filter((file) =>
          file.endsWith(".map"),
        );
        assert.equal(result.filesCompiled, maps.length);

        const diff = await compareDirectories(outputDir, expectedDir);
        assert.strictEqual(
          diff,
          null,
          `Snapshot mismatch for ${fixtureName}:\n${diff}`,
        );
      });
    }
  }

  describe("error conditions", () => {
    test("missing-workspace-member: throws when workspace dep not found", async () => {
      const fixtureDir = join(fixturesDir, "missing-workspace-member");
      const inputDir = join(fixtureDir, "input");
      const outputDir = join(fixtureDir, "output");

      await rm(outputDir, { recursive: true, force: true });

      let targetFile: string;
      try {
        targetFile = await readFile(join(inputDir, "target"), "utf-8");
      } catch {
        throw new Error(
          "missing-workspace-member fixture must have a target file",
        );
      }
      const packageDir = join(inputDir, targetFile.trim());

      await assert.rejects(
        () => bundle({ packageDir, outDir: outputDir }),
        (error: Error) => {
          assert.ok(
            error.message.includes("nonexistent-pkg"),
            `Error should mention "nonexistent-pkg", got: ${error.message}`,
          );
          assert.ok(
            error.message.includes("not found in workspace members"),
            `Error should mention "not found in workspace members", got: ${error.message}`,
          );
          return true;
        },
      );
    });

    test("package-not-in-workspace: throws when target package is not in workspace", async () => {
      const fixtureDir = join(fixturesDir, "package-not-in-workspace");
      const inputDir = join(fixtureDir, "input");
      const outputDir = join(fixtureDir, "output");

      await rm(outputDir, { recursive: true, force: true });

      const targetFile = await readFile(join(inputDir, "target"), "utf-8");
      const packageDir = join(inputDir, targetFile.trim());

      await assert.rejects(
        () => bundle({ packageDir, outDir: outputDir }),
        (error: Error) => {
          assert.ok(
            error.message.includes("not listed as a member"),
            `Error should mention "not listed as a member", got: ${error.message}`,
          );
          return true;
        },
      );
    });

    test("version-conflict: throws when external deps have incompatible versions", async () => {
      const fixtureDir = join(fixturesDir, "version-conflict");
      const inputDir = join(fixtureDir, "input");
      const outputDir = join(fixtureDir, "output");

      await rm(outputDir, { recursive: true, force: true });

      const targetFile = await readFile(join(inputDir, "target"), "utf-8");
      const packageDir = join(inputDir, targetFile.trim());

      await assert.rejects(
        () => bundle({ packageDir, outDir: outputDir }),
        (error: Error) => {
          assert.ok(
            error.message.includes("Version conflicts detected"),
            `Error should mention "Version conflicts detected", got: ${error.message}`,
          );
          assert.ok(
            error.message.includes("leftpad"),
            `Error should mention "leftpad", got: ${error.message}`,
          );
          return true;
        },
      );
    });
  });
});
