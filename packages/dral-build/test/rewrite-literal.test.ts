import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SourceMap } from "node:module";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { build } from "../src/index.ts";

describe("a rewritten import specifier", () => {
  it("keeps the source map positions of the part that did not change, however long the changed end", async () => {
    const packageDir = await mkdtemp(join(tmpdir(), "dral-build-literal-"));
    const files = new Map([
      [
        "package.json",
        JSON.stringify({
          name: "literal-test",
          type: "module",
          main: "src/a.ts",
        }),
      ],
      ["src/a.ts", "import { b } from './b.ts?v=1';\nexport const a = b;\n"],
      ["src/b.ts", "export const b = 1;\n"],
    ]);
    for (const [path, content] of files) {
      await mkdir(dirname(join(packageDir, path)), { recursive: true });
      await writeFile(join(packageDir, path), content);
    }
    const outDir = join(packageDir, "out");
    try {
      await build({ packageDir, outDir });

      const code = await readFile(join(outDir, "src/a.ts.js"), "utf-8");
      assert.match(code, /^import \{ b \} from '\.\/b\.ts\.js\?v=1';\n/);

      const map = new SourceMap(
        JSON.parse(await readFile(join(outDir, "src/a.ts.js.map"), "utf-8")),
      );
      // The "b" of "./b.ts" maps to itself, not to the start of the literal
      const column = code.indexOf("./b") + 2;
      const entry = map.findEntry(0, column);
      assert.ok("originalColumn" in entry);
      assert.equal(entry.originalColumn, column);
    } finally {
      await rm(packageDir, { recursive: true, force: true });
    }
  });
});
