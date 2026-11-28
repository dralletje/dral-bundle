import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { build } from "../src/index.ts";

/**
 * A loader that puts a line in front of src/index.js and says so in an
 * inline source map (no `names`, no `file`: both optional), naming the
 * file by its file: URL as loaders do.
 */
const loader = `
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('/src/index.js')) return nextLoad(url, context);
    const original = readFileSync(new URL(url), 'utf-8');
    const map = { version: 3, sources: [url], sourcesContent: [original], mappings: ';AAAA,MAAM,EAAE;AACR' };
    const inline = Buffer.from(JSON.stringify(map)).toString('base64');
    return {
      format: 'module',
      source: '// added by the loader\\n' + original + '//# sourceMappingURL=data:application/json;base64,' + inline + '\\n',
      shortCircuit: true,
    };
  },
});
`;

describe("a loader's inline source map", () => {
  it("is composed into the written map, whose sources point at the original file", async () => {
    const packageDir = await mkdtemp(join(tmpdir(), "dral-build-inline-map-"));
    const files = new Map([
      [
        "package.json",
        JSON.stringify({
          name: "inline-map-test",
          version: "1.0.0",
          type: "module",
          main: "src/index.js",
        }),
      ],
      [
        "node.config.json",
        JSON.stringify({ nodeOptions: { import: ["./loaders/prepend.mjs"] } }),
      ],
      ["loaders/prepend.mjs", loader],
      [
        "src/index.js",
        "import { b } from './b.ts';\nexport const a = b + 1;\n",
      ],
      ["src/b.ts", "export const b: number = 1;\n"],
    ]);
    for (const [path, content] of files) {
      await mkdir(dirname(join(packageDir, path)), { recursive: true });
      await writeFile(join(packageDir, path), content);
    }

    const outDir = join(packageDir, "__out");
    try {
      await build({ packageDir, outDir });

      assert.equal(
        await readFile(join(outDir, "src/index.js"), "utf-8"),
        "// added by the loader\nimport { b } from './b.ts.js';\nexport const a = b + 1;\n//# sourceMappingURL=index.js.map\n",
      );

      const written = await readFile(join(outDir, "src/index.js.map"), "utf-8");
      const map = JSON.parse(written);
      assert.equal(map.version, 3);
      assert.equal(map.file, "index.js");
      // The loader's file: URL, as a path from the output file
      assert.deepEqual(map.sources, ["index.js"]);
      assert.deepEqual(map.names, []);
      assert.deepEqual(map.sourcesContent, [
        "import { b } from './b.ts';\nexport const a = b + 1;\n",
      ]);
      // Byte for byte, key order included: what the build writes today
      assert.equal(written, EXPECTED_COMPOSED_MAP);

      // Without a loader map, the edits' own map (key order version, file, sources, names, mappings, sourcesContent)
      assert.equal(
        await readFile(join(outDir, "src/b.ts.js.map"), "utf-8"),
        EXPECTED_PLAIN_MAP,
      );
    } finally {
      await rm(packageDir, { recursive: true, force: true });
    }
  });
});

// @jridgewell/remapping's key order, its empty ignoreList included
const EXPECTED_COMPOSED_MAP =
  '{"version":3,"file":"index.js","mappings":";AAAA,MAAM,EAAE;AACR","names":[],"ignoreList":[],"sources":["index.js"],' +
  String.raw`"sourcesContent":["import { b } from './b.ts';\nexport const a = b + 1;\n"]}`;
// magic-string's map, then sourcesContent added last
const EXPECTED_PLAIN_MAP =
  '{"version":3,"file":"b.ts.js","sources":["b.ts"],"names":[],"mappings":"AAAA,MAAM,CAAC,KAAK,CAAC,CAAC,CAAC,CAAC,CAAC,CAAC,CAAC,CAAC,CAAC,CAAC,CAAC,CAAC,CAAC,CAAC;",' +
  String.raw`"sourcesContent":["export const b: number = 1;\n"]}`;
