import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolvePackageExport } from "../src/index.ts";

const conditions = ["node", "import"];

describe("resolvePackageExport", () => {
  it('uses main for "." without exports, and the path itself for a subpath', () => {
    assert.equal(
      resolvePackageExport({ main: "src/index.ts" }, ".", conditions),
      "src/index.ts",
    );
    assert.equal(resolvePackageExport({}, ".", conditions), null);
    assert.equal(
      resolvePackageExport({ main: "src/index.ts" }, "./src/x.ts", conditions),
      "./src/x.ts",
    );
  });

  it('takes a string or a conditions object as the "." export', () => {
    assert.equal(
      resolvePackageExport({ exports: "./src/index.ts" }, ".", conditions),
      "./src/index.ts",
    );
    assert.equal(
      resolvePackageExport({ exports: "./src/index.ts" }, "./x", conditions),
      null,
    );
    assert.equal(
      resolvePackageExport(
        { exports: { require: "./cjs.cjs", import: "./esm.ts" } },
        ".",
        conditions,
      ),
      "./esm.ts",
    );
  });

  it("resolves subpaths, and leaves unexported ones out", () => {
    const packageJson = {
      exports: { ".": "./src/index.ts", "./greet": "./src/greet.ts" },
    };
    assert.equal(
      resolvePackageExport(packageJson, "./greet", conditions),
      "./src/greet.ts",
    );
    assert.equal(
      resolvePackageExport(packageJson, "./other", conditions),
      null,
    );
  });

  it("picks conditions in the order they are written, with default always applying", () => {
    const packageJson = {
      exports: {
        ".": {
          types: "./index.d.ts",
          browser: "./browser.ts",
          node: "./node.ts",
          default: "./index.ts",
        },
      },
    };
    assert.equal(
      resolvePackageExport(packageJson, ".", conditions),
      "./node.ts",
    );
    assert.equal(resolvePackageExport(packageJson, ".", []), "./index.ts");
  });

  it("expands patterns, the longest prefix first, and honours null exclusions", () => {
    const packageJson = {
      exports: {
        "./*": "./src/*.ts",
        "./utils/*": "./src/utils/*/index.ts",
        "./internal/*": null,
      },
    };
    assert.equal(
      resolvePackageExport(packageJson, "./greet", conditions),
      "./src/greet.ts",
    );
    assert.equal(
      resolvePackageExport(packageJson, "./utils/text", conditions),
      "./src/utils/text/index.ts",
    );
    assert.equal(
      resolvePackageExport(packageJson, "./internal/secret", conditions),
      null,
    );
  });

  it("takes the first target of an array that resolves", () => {
    const packageJson = {
      exports: { ".": [{ worker: "./worker.ts" }, "./index.ts"] },
    };
    assert.equal(
      resolvePackageExport(packageJson, ".", conditions),
      "./index.ts",
    );
  });
});
