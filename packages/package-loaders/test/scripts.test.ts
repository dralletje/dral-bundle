import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { scriptLoaders, loaderFlagsIn } from "../src/scripts.ts";

describe("scriptLoaders: --import", () => {
  it("extracts --import with space-separated value", () => {
    const input = "node --import ./loaders/register.ts app.ts";
    const result = scriptLoaders(input).imports;
    assert.deepStrictEqual(result, ["./loaders/register.ts"]);
  });

  it("extracts --import with equals-separated value", () => {
    const input = "node --import=./loaders/register.ts app.ts";
    const result = scriptLoaders(input).imports;
    assert.deepStrictEqual(result, ["./loaders/register.ts"]);
  });

  it("extracts multiple --import flags", () => {
    const input = "node --import ./loader1.ts --import ./loader2.ts app.ts";
    const result = scriptLoaders(input).imports;
    assert.deepStrictEqual(result, ["./loader1.ts", "./loader2.ts"]);
  });

  it("extracts mixed --import styles", () => {
    const input = "node --import ./loader1.ts --import=./loader2.ts app.ts";
    const result = scriptLoaders(input).imports;
    assert.deepStrictEqual(result, ["./loader1.ts", "./loader2.ts"]);
  });

  it("returns empty array for command without --import", () => {
    const input = "node app.ts";
    const result = scriptLoaders(input).imports;
    assert.deepStrictEqual(result, []);
  });

  it("returns empty array for empty string", () => {
    const input = "";
    const result = scriptLoaders(input).imports;
    assert.deepStrictEqual(result, []);
  });

  it("ignores --import at end of command with no value", () => {
    const input = "node --import";
    const result = scriptLoaders(input).imports;
    assert.deepStrictEqual(result, []);
  });

  it("deduplicates identical loader paths", () => {
    const input = "node --import ./loader.ts --import ./loader.ts app.ts";
    const result = scriptLoaders(input).imports;
    assert.deepStrictEqual(result, ["./loader.ts"]);
  });

  it("handles realistic npm script with other flags", () => {
    const input =
      "node --import ./loaders/css-register.ts --experimental-vm-modules --test 'tests/**/*.test.ts'";
    const result = scriptLoaders(input).imports;
    assert.deepStrictEqual(result, ["./loaders/css-register.ts"]);
  });

  it("handles tsx or ts-node style commands", () => {
    const input = "tsx --import ./register.ts src/index.ts";
    const result = scriptLoaders(input).imports;
    assert.deepStrictEqual(result, ["./register.ts"]);
  });
});

describe("loaderFlagsIn", () => {
  it("finds --import, --require, -r, --loader and --experimental-loader, with their values", () => {
    assert.deepEqual(
      loaderFlagsIn(
        "--import ./a.mjs --require=./b.cjs -r c --loader d --experimental-loader=e",
      ),
      [
        "--import ./a.mjs",
        "--require=./b.cjs",
        "-r c",
        "--loader d",
        "--experimental-loader=e",
      ],
    );
  });

  it("ignores other flags", () => {
    assert.deepEqual(
      loaderFlagsIn(
        "--no-warnings --max-old-space-size=4096 --test-reporter=tap",
      ),
      [],
    );
  });

  it("finds nothing in an empty NODE_OPTIONS", () => {
    assert.deepEqual(loaderFlagsIn(""), []);
  });
});

describe("scriptLoaders: other loader flags", () => {
  it("reports --require, --loader and --experimental-loader in any command", () => {
    assert.deepStrictEqual(
      scriptLoaders(
        "mocha --require ./setup.cjs && node --loader ./l.mjs --experimental-loader=./e.mjs app.js",
      ).other,
      [
        "--require ./setup.cjs",
        "--loader ./l.mjs",
        "--experimental-loader=./e.mjs",
      ],
    );
  });

  it("reports -r only in a node command", () => {
    assert.deepStrictEqual(
      scriptLoaders("rm -r dist && node -r ./setup.cjs app.js").other,
      ["-r ./setup.cjs"],
    );
  });

  it("finds --import across chained commands", () => {
    assert.deepStrictEqual(
      scriptLoaders(
        "tsc && node --import ./a.mjs x.js; node --import=./b.mjs y.js",
      ).imports,
      ["./a.mjs", "./b.mjs"],
    );
  });
});
