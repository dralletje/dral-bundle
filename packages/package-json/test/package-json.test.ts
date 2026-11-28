import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  exportsValueSchema,
  parsePackageJson,
  readPackageJson,
  type PackageJson,
} from "package-json";

const path = "/x/package.json";

/** The Error thrown by parsePackageJson(text, path). */
function errorOf(text: string): Error {
  try {
    parsePackageJson(text, path);
  } catch (error) {
    assert.ok(error instanceof Error, "throws an Error");
    return error;
  }
  assert.fail("did not throw");
}

describe("parsePackageJson", () => {
  it("parses a valid package.json and keeps fields it does not know", () => {
    const source = {
      name: "app",
      version: "1.2.3",
      private: true,
      type: "module",
      main: "src/index.ts",
      module: "src/index.ts",
      types: "src/index.ts",
      bin: { app: "src/cli.ts" },
      exports: { ".": "./src/index.ts" },
      imports: { "#x": "./src/x.ts" },
      files: ["assets"],
      scripts: { test: "node --test" },
      dependencies: { leftpad: "^1.0.0" },
      devDependencies: { typescript: "^7.0.0" },
      peerDependencies: { react: "^19.0.0" },
      optionalDependencies: { fsevents: "^2.3.0" },
      peerDependenciesMeta: { react: { optional: true } },
      license: "MIT",
      publishConfig: { access: "public" },
      keywords: ["a", "b"],
    };
    const parsed: PackageJson = parsePackageJson(JSON.stringify(source), path);
    assert.deepEqual(parsed, source);
    // The typed fields have their types
    const name: string | undefined = parsed.name;
    const bin: string | Record<string, string> | undefined = parsed.bin;
    assert.equal(name, "app");
    assert.deepEqual(bin, { app: "src/cli.ts" });
  });

  it("accepts a package.json with none of the typed fields, and bin as a string", () => {
    assert.deepEqual(parsePackageJson("{}", path), {});
    assert.deepEqual(parsePackageJson('{"bin":"cli.js"}', path), {
      bin: "cli.js",
    });
  });

  it("keeps the source's key order, unknown fields included", () => {
    // The published package.json is written in this order: a schema that
    // puts its own keys first would reorder it
    const text =
      '{"license":"MIT","name":"app","custom":1,"exports":"./a.js","version":"1.0.0","type":"module"}';
    assert.deepEqual(Object.keys(parsePackageJson(text, path)), [
      "license",
      "name",
      "custom",
      "exports",
      "version",
      "type",
    ]);
  });

  it("accepts nested exports: conditions, subpaths, fallback arrays, null", () => {
    const exports = {
      ".": {
        types: "./dist/index.d.ts",
        node: { import: "./dist/node.js", default: "./dist/node.cjs" },
        default: ["./dist/a.js", { browser: "./dist/b.js" }],
      },
      "./internal/*": null,
      "./feature": "./dist/feature.js",
    };
    const imports = {
      "#dep": { node: "dep-node", default: "./dep.js" },
      "#none": null,
    };
    const parsed = parsePackageJson(JSON.stringify({ exports, imports }), path);
    assert.deepEqual(parsed.exports, exports);
    assert.deepEqual(parsed.imports, imports);
    assert.deepEqual(parsePackageJson('{"exports":null}', path).exports, null);
  });

  it("throws on invalid JSON, with the path first", () => {
    const error = errorOf('{"name": "app",');
    assert.ok(error.message.startsWith(`${path}: `), error.message);
  });

  it("throws on JSON that is not an object, with the path first", () => {
    for (const text of ["[]", '"app"', "null", "5"]) {
      const error = errorOf(text);
      assert.ok(
        error.message.startsWith(`${path}: `),
        `${text}: ${error.message}`,
      );
    }
  });

  it("throws on a field of the wrong type, naming the path and the field", () => {
    assert.match(errorOf('{"bin": 5}').message, /^\/x\/package\.json: "bin"/);
    assert.match(
      errorOf('{"files": "src"}').message,
      /^\/x\/package\.json: "files"/,
    );
    assert.match(
      errorOf('{"private": "yes"}').message,
      /^\/x\/package\.json: "private"/,
    );
    assert.match(
      errorOf('{"dependencies": {"a": 1}}').message,
      /^\/x\/package\.json: "dependencies(\.a)?"/,
    );
    assert.match(
      errorOf('{"peerDependenciesMeta": {"react": {"optional": "yes"}}}')
        .message,
      /^\/x\/package\.json: "peerDependenciesMeta/,
    );
  });

  it("throws on a wrong value deep inside exports, naming exports", () => {
    assert.match(
      errorOf('{"exports": {".": {"import": 5}}}').message,
      /^\/x\/package\.json: "exports/,
    );
    assert.match(
      errorOf('{"exports": true}').message,
      /^\/x\/package\.json: "exports/,
    );
  });
});

describe("exportsValueSchema", () => {
  it("is recursive: accepts any depth of strings, null, arrays and objects, nothing else", () => {
    assert.equal(
      v.is(exportsValueSchema, { a: [{ b: { c: null } }, "./x.js"] }),
      true,
    );
    assert.equal(v.is(exportsValueSchema, { a: [{ b: { c: 1 } }] }), false);
    assert.equal(v.is(exportsValueSchema, false), false);
  });
});

describe("readPackageJson", () => {
  it("reads <dir>/package.json", async () => {
    const dir = await mkdtemp(join(tmpdir(), "package-json-test-"));
    try {
      await writeFile(join(dir, "package.json"), '{"name":"app","x":{"y":1}}');
      assert.deepEqual(await readPackageJson(dir), {
        name: "app",
        x: { y: 1 },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects an invalid one with <dir>/package.json first in the message", async () => {
    const dir = await mkdtemp(join(tmpdir(), "package-json-test-"));
    try {
      await writeFile(join(dir, "package.json"), '{"version": 1}');
      await assert.rejects(readPackageJson(dir), (error) => {
        assert.ok(error instanceof Error);
        assert.ok(
          error.message.startsWith(`${join(dir, "package.json")}: "version"`),
          error.message,
        );
        return true;
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects when there is no package.json", async () => {
    const dir = await mkdtemp(join(tmpdir(), "package-json-test-"));
    try {
      await assert.rejects(readPackageJson(dir), /package\.json/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
