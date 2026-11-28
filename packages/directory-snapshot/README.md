# directory-snapshot

Snapshot testing for tools that write folders: compare what a test wrote to a folder of expected files, byte for byte.

```ts
import {
  compareDirectories,
  fixtureNames,
  listFiles,
} from "directory-snapshot";

for (const name of await fixtureNames(fixturesDir, ["input", "expected"])) {
  // ... write fixturesDir/name/output from fixturesDir/name/input
  const diff = await compareDirectories(
    join(fixturesDir, name, "output"),
    join(fixturesDir, name, "expected"),
  );
  assert.equal(diff, null, diff ?? "");
}
```

- `compareDirectories(output, expected)`: null when both hold the same files with the same bytes, else the first missing, extra or different file (with the first differing line)
- `fixtureNames(dir, required)`: the folders in `dir` that have all of `required`, sorted
- `listFiles(dir)`: every file under `dir`, relative, sorted

This is a private workspace package -- not published to npm.
