import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { build } from "../src/index.ts";

describe("mapSpecifier", () => {
  it("rewrites bare imports in JavaScript and declarations, and only bare ones", async () => {
    const packageDir = await mkdtemp(
      join(tmpdir(), "dral-build-map-specifier-"),
    );
    const files = new Map([
      [
        "package.json",
        JSON.stringify({
          name: "map-specifier-test",
          type: "module",
          main: "src/index.ts",
          imports: { "#local": "./src/local.ts" },
        }),
      ],
      [
        "tsconfig.json",
        JSON.stringify({
          compilerOptions: {
            module: "nodenext",
            allowImportingTsExtensions: true,
            strict: true,
          },
        }),
      ],
      [
        "src/index.ts",
        [
          "import { other } from 'other-package/sub';",
          "import { local } from '#local';",
          "import { sibling } from './sibling.ts';",
          "export type { Shape } from 'other-package/sub';",
          "export const where = import.meta.resolve('other-package/sub');",
          "export const all = [other, local, sibling];",
          "",
        ].join("\n"),
      ],
      ["src/local.ts", "export const local = 1;\n"],
      ["src/sibling.ts", "export const sibling = 2;\n"],
    ]);
    for (const [path, content] of files) {
      await mkdir(dirname(join(packageDir, path)), { recursive: true });
      await writeFile(join(packageDir, path), content);
    }

    let calls: [string, string][] = [];
    const outDir = join(packageDir, "__out");
    try {
      await build({
        packageDir,
        outDir,
        mapSpecifier: (specifier, fromFile) => {
          calls.push([specifier, fromFile]);
          return specifier === "other-package/sub"
            ? "./elsewhere.js"
            : undefined;
        },
      });

      const code = await readFile(join(outDir, "src/index.ts.js"), "utf-8");
      assert.match(code, /from "\.\/elsewhere\.js"/);
      assert.match(code, /from ["']#local["']/);
      assert.match(code, /from ["']\.\/sibling\.ts\.js["']/);
      assert.match(code, /import\.meta\.resolve\("\.\/elsewhere\.js"\)/);

      const declarations = await readFile(
        join(outDir, "src/index.ts.d.ts"),
        "utf-8",
      );
      assert.match(
        declarations,
        /export type \{ Shape \} from '\.\/elsewhere\.js';/,
      );

      // Only bare specifiers are asked about (the import, then the
      // import.meta.resolve); the .d.ts reports its own path
      assert.deepEqual(calls.toSorted(), [
        ["other-package/sub", "src/index.ts"],
        ["other-package/sub", "src/index.ts"],
        ["other-package/sub", "src/index.ts.d.ts"],
      ]);
    } finally {
      await rm(packageDir, { recursive: true, force: true });
    }
  });
});
