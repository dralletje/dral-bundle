import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { build } from "../src/index.ts";

async function writePackage(files: Map<string, string>): Promise<string> {
  const packageDir = await mkdtemp(join(tmpdir(), "dral-build-bin-"));
  for (const [path, content] of files) {
    await mkdir(dirname(join(packageDir, path)), { recursive: true });
    await writeFile(join(packageDir, path), content);
  }
  return packageDir;
}

describe("a bin file without a shebang", () => {
  it("gets one, its source map shifted by that line, and becomes executable", async () => {
    const packageDir = await writePackage(
      new Map([
        [
          "package.json",
          JSON.stringify({
            name: "bin-map-test",
            version: "1.0.0",
            type: "module",
            bin: "src/cli.ts",
          }),
        ],
        ["src/cli.ts", 'const name: string = "cli";\nconsole.log(name);\n'],
      ]),
    );
    const outDir = join(packageDir, "out");
    try {
      await build({ packageDir, outDir });

      assert.equal(
        await readFile(join(outDir, "src/cli.ts.js"), "utf-8"),
        '#!/usr/bin/env node\nconst name         = "cli";\nconsole.log(name);\n//# sourceMappingURL=cli.ts.js.map\n',
      );
      const map = JSON.parse(
        await readFile(join(outDir, "src/cli.ts.js.map"), "utf-8"),
      );
      // The shebang line maps to nothing; the code starts on the second line
      assert.match(map.mappings, /^;AAAA/);
      assert.equal(
        (await stat(join(outDir, "src/cli.ts.js"))).mode & 0o777,
        0o755,
      );
    } finally {
      await rm(packageDir, { recursive: true, force: true });
    }
  });
});
