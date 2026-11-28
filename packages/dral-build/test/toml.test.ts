import { describe, it } from "node:test";
import { deepStrictEqual } from "node:assert/strict";
import { toml_test } from "@dral/toml-tests";
import { build } from "../src/index.ts";
import { readFile, writeFile, mkdir, readdir, rm } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

async function readDirRecursive(
  dir: string,
  baseDir: string,
  declarations: boolean,
): Promise<Map<string, string>> {
  let result = new Map<string, string>();
  const entries = await readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);

    if (entry.isDirectory()) {
      const subFiles = await readDirRecursive(fullPath, baseDir, declarations);
      for (const [path, content] of subFiles) result.set(path, content);
    } else {
      if (entry.name.endsWith(".map")) continue;
      if (!declarations && entry.name.endsWith(".d.ts")) continue;
      const relative = fullPath.slice(baseDir.length + 1);
      let content = await readFile(fullPath, "utf-8");
      // Source maps are left out of the comparison, the comment that links
      // one too: checked here instead, for every .js that has a map
      if (entries.some((sibling) => sibling.name === `${entry.name}.map`)) {
        const comment = `//# sourceMappingURL=${encodeURIComponent(entry.name)}.map\n`;
        if (!content.endsWith(`\n${comment}`)) {
          throw new Error(
            `${relative}: does not end with ${JSON.stringify(comment)}`,
          );
        }
        content = content.slice(0, -comment.length);
      }
      result.set(relative, content);
    }
  }

  return result;
}

// @dral/toml-tests parses expectations into null-prototype objects, which
// deepStrictEqual tells apart from the plain objects the build returns, so
// compare against a plain copy.
const harness = {
  describe,
  it,
  equal: (actual: unknown, expected: unknown) =>
    deepStrictEqual(actual, structuredClone(expected)),
};

const buildFromFiles = async (
  input: Record<string, string>,
  options: { declarations?: boolean },
) => {
  const tmpDir = await mkdtemp(join(tmpdir(), "dral-build-test-"));

  try {
    for (const [filePath, content] of Object.entries(input)) {
      const fullPath = join(tmpDir, filePath);
      await mkdir(dirname(fullPath), { recursive: true });
      await writeFile(fullPath, content, "utf-8");
    }

    const outDir = join(tmpDir, "__out");
    await build({ packageDir: tmpDir, outDir });

    // The harness compares plain objects
    return Object.fromEntries(
      await readDirRecursive(outDir, outDir, options.declarations ?? false),
    );
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
};

const tomlDir = join(import.meta.dirname, "toml");

for (const file of readdirSync(tomlDir)
  .filter((f) => f.endsWith(".toml"))
  .sort()) {
  const toml = readFileSync(join(tomlDir, file), "utf-8");
  toml_test(toml, buildFromFiles, harness, file);
}
