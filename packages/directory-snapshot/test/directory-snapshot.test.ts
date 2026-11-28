import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { compareDirectories, fixtureNames, listFiles } from "../src/index.ts";

async function folder(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "directory-snapshot-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

describe("directory-snapshot", () => {
  it("lists files recursively, sorted", async () => {
    const dir = await folder({ "b.txt": "", "a/c.txt": "", "a/b/d.txt": "" });
    try {
      assert.deepEqual(await listFiles(dir), [
        join("a", "b", "d.txt"),
        join("a", "c.txt"),
        "b.txt",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("compares directories: same, missing, extra, different", async () => {
    const expected = await folder({ "x.txt": "one\ntwo\n", "y.txt": "y" });
    const same = await folder({ "x.txt": "one\ntwo\n", "y.txt": "y" });
    const missing = await folder({ "x.txt": "one\ntwo\n" });
    const extra = await folder({
      "x.txt": "one\ntwo\n",
      "y.txt": "y",
      "z.txt": "",
    });
    const different = await folder({ "x.txt": "one\nthree\n", "y.txt": "y" });
    try {
      assert.equal(await compareDirectories(same, expected), null);
      assert.equal(
        await compareDirectories(missing, expected),
        "File missing in output: y.txt",
      );
      assert.equal(
        await compareDirectories(extra, expected),
        "Extra file in output: z.txt",
      );
      assert.equal(
        await compareDirectories(different, expected),
        'File differs: x.txt\n  First difference at line 2:\n  Expected: "two"\n  Got:      "three"',
      );
    } finally {
      for (const dir of [expected, same, missing, extra, different])
        await rm(dir, { recursive: true, force: true });
    }
  });

  it("finds fixtures that have the folders asked for", async () => {
    const dir = await folder({
      "both/input/a": "",
      "both/expected/a": "",
      "input-only/input/a": "",
      "loose.txt": "",
    });
    try {
      assert.deepEqual(await fixtureNames(dir, ["input"]), [
        "both",
        "input-only",
      ]);
      assert.deepEqual(await fixtureNames(dir, ["input", "expected"]), [
        "both",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
