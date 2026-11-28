import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import { transform } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transformJsx } from "../src/index.ts";

// Each case in test/cases is compiled twice: by esbuild (automatic JSX, the
// reference) and by transformJsx followed by Node's type stripping. Both are
// imported and must give the same element tree (keys included) and HTML.
const casesDir = join(import.meta.dirname, "cases");
const outDir = join(import.meta.dirname, "out");

async function load(file: string, code: string) {
  await writeFile(file, code);
  const module = await import(pathToFileURL(file).href);
  const tree = JSON.stringify(module.default(), (_key, value) => {
    if (value && typeof value === "object" && value.$$typeof)
      return { type: value.type, key: value.key, props: value.props };
    if (typeof value === "function") return `fn:${value.name}`;
    if (typeof value === "symbol") return String(value);
    return value;
  });
  return { tree, html: renderToStaticMarkup(createElement(module.default)) };
}

describe("transformJsx", async () => {
  before(async () => {
    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
  });

  for (const name of (await readdir(casesDir)).sort()) {
    it(`${name}: same result as esbuild, TypeScript and lines kept`, async () => {
      const source = await readFile(join(casesDir, name), "utf-8");
      const tsx = name.endsWith(".tsx");

      const reference = await transform(source, {
        loader: tsx ? "tsx" : "jsx",
        jsx: "automatic",
        format: "esm",
      });
      const { code } = transformJsx(source, name);

      // Only JSX changed: every line is still on its line
      assert.equal(code.split("\n").length, source.split("\n").length);
      // TypeScript is still there, for Node to strip
      const javascript = tsx
        ? stripTypeScriptTypes(code, { mode: "strip" })
        : code;

      const expected = await load(
        join(outDir, `${name}.esbuild.mjs`),
        reference.code,
      );
      const actual = await load(join(outDir, `${name}.mjs`), javascript);
      assert.equal(actual.tree, expected.tree);
      assert.equal(actual.html, expected.html);
    });
  }

  it("keeps type annotations, generics and satisfies in a .tsx", () => {
    const source =
      "type P = { name: string };\nexport const View = <T,>(p: P & { item: T }) => <b title={p.name satisfies string}>{p.name as string}</b>;\n";
    const { code } = transformJsx(source, "view.tsx");
    assert.match(code, /type P = \{ name: string \};/);
    assert.match(code, /<T,>\(p: P & \{ item: T \}\)/);
    assert.match(code, /p\.name satisfies string/);
    assert.match(code, /p\.name as string/);
    assert.match(code, /_jsx\("b", \{/);
  });

  it("leaves a file without JSX as it is, without a map", () => {
    const source = "export const answer: number = 42;\n";
    assert.deepEqual(transformJsx(source, "plain.tsx"), {
      code: source,
      map: null,
    });
  });

  it("puts the runtime import after a shebang and directives", () => {
    const { code } = transformJsx(
      '#!/usr/bin/env node\n"use client";\nexport const x = <i />;\n',
      "x.jsx",
    );
    assert.match(
      code,
      /^#!\/usr\/bin\/env node\n"use client"; import \{ jsx as _jsx \} from "react\/jsx-runtime"; \n/,
    );
  });
});
