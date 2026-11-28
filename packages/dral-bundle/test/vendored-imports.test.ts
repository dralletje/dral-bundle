import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { readFile, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { bundle } from "../src/index.ts";

/**
 * Runs the bundled output with Node: every import a vendored package makes
 * must resolve in the published layout. The fixture has three private
 * workspace packages:
 * - lib: exports "." and "./greet"
 * - mid: imports "lib/greet" (a vendored package using another's subpath)
 * - own: imports its own "#internal"
 * and app reaches each in a separate export, so one failing import does not
 * hide the others.
 */
const fixtureDir = resolve(
  import.meta.dirname,
  "../test-fixtures/vendored-imports",
);
const inputDir = join(fixtureDir, "input");
const outputDir = join(fixtureDir, "output");

async function load(file: string): Promise<{ result: string }> {
  return import(pathToFileURL(join(outputDir, file)).href);
}

describe("vendored imports resolve in the output", () => {
  before(async () => {
    await rm(outputDir, { recursive: true, force: true });
    await bundle({
      packageDir: join(inputDir, "packages/app"),
      outDir: outputDir,
    });
  });

  test("the root of a vendored package", async () => {
    const { result } = await load("src/root.ts.js");
    assert.equal(result, "lib");
  });

  test('a subpath export of a vendored package ("lib/greet")', async () => {
    const { result } = await load("src/subpath.ts.js");
    assert.equal(result, "hello app");
  });

  test("declarations point at the vendored package too", async () => {
    const declarations = await readFile(
      join(outputDir, "src/subpath.ts.d.ts"),
      "utf-8",
    );
    assert.match(
      declarations,
      /export type \{ Greeting \} from '\.\.\/vendor\/lib\/src\/greet\.ts\.js';/,
    );
  });

  test("a subpath export, imported by another vendored package", async () => {
    const { result } = await load("src/vendored-subpath.ts.js");
    assert.equal(result, "HELLO MID");
  });

  test("a vendored package imported from two places is one module", async () => {
    const { result } = await load("src/shared.ts.js");
    assert.equal(result, "true");
  });

  test('a vendored package\'s own "#internal" import', async () => {
    const { result } = await load("src/own-imports.ts.js");
    assert.equal(result, "from #internal");
  });

  test("the output package.json carries the vendored packages' peers, with no workspace: left", async () => {
    const packageJson = JSON.parse(
      await readFile(join(outputDir, "package.json"), "utf-8"),
    );
    assert.deepEqual(packageJson.peerDependencies, {
      react: "^19.1.0",
      "react-dom": "^19.0.0",
    });
    assert.deepEqual(packageJson.peerDependenciesMeta, {
      "react-dom": { optional: true },
    });
    assert.doesNotMatch(JSON.stringify(packageJson), /workspace:/);
  });

  test('every "imports" target in the output package.json exists', async () => {
    const packageJson = JSON.parse(
      await readFile(join(outputDir, "package.json"), "utf-8"),
    );
    let missing: string[] = [];
    for (const [key, target] of Object.entries(packageJson.imports ?? {})) {
      if (typeof target !== "string") continue;
      try {
        await stat(join(outputDir, target));
      } catch {
        missing.push(`${key} -> ${target}`);
      }
    }
    assert.deepEqual(missing, []);
  });
});
