import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

/** Every file under `dir`, as paths relative to it, sorted. */
export async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
}

/** Where two files' bytes differ, for a person to read; null when they are the same. */
async function compareFiles(
  outputPath: string,
  expectedPath: string,
): Promise<string | null> {
  const output = await readFile(outputPath);
  const expected = await readFile(expectedPath);
  if (output.equals(expected)) return null;

  const outputLines = output.toString("utf-8").split("\n");
  const expectedLines = expected.toString("utf-8").split("\n");
  for (let i = 0; i < Math.max(outputLines.length, expectedLines.length); i++) {
    if (outputLines[i] !== expectedLines[i]) {
      return (
        `First difference at line ${i + 1}:\n` +
        `  Expected: ${JSON.stringify(expectedLines[i] ?? "(missing)")}\n` +
        `  Got:      ${JSON.stringify(outputLines[i] ?? "(missing)")}`
      );
    }
  }
  return `Bytes differ (${output.length} vs ${expected.length}), lines do not`;
}

/**
 * How `outputDir` differs from `expectedDir`, byte for byte: the first
 * missing, extra or different file. Null when they hold the same files.
 */
export async function compareDirectories(
  outputDir: string,
  expectedDir: string,
): Promise<string | null> {
  const outputFiles = await listFiles(outputDir);
  const expectedFiles = await listFiles(expectedDir);

  const outputSet = new Set(outputFiles);
  const missing = expectedFiles.find((file) => !outputSet.has(file));
  if (missing !== undefined) return `File missing in output: ${missing}`;
  const expectedSet = new Set(expectedFiles);
  const extra = outputFiles.find((file) => !expectedSet.has(file));
  if (extra !== undefined) return `Extra file in output: ${extra}`;

  for (const file of outputFiles) {
    const diff = await compareFiles(
      join(outputDir, file),
      join(expectedDir, file),
    );
    if (diff !== null) return `File differs: ${file}\n  ${diff}`;
  }
  return null;
}

/** The folders in `fixturesDir` that have every one of `required` (e.g. "input", "expected"), sorted. */
export async function fixtureNames(
  fixturesDir: string,
  required: string[],
): Promise<string[]> {
  let names: string[] = [];
  for (const entry of await readdir(fixturesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const present = await Promise.all(
      required.map((name) =>
        readdir(join(fixturesDir, entry.name, name)).then(
          () => true,
          () => false,
        ),
      ),
    );
    if (present.every(Boolean)) names.push(entry.name);
  }
  return names.sort();
}
