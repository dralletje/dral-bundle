import { glob } from "glob";
import { basename, relative } from "node:path";
import type { PackageJson } from "package-json";

/**
 * Extra files copied as they are, next to what the entry points reach:
 * what the "files" field matches, and README, LICENSE and CHANGELOG at the
 * package root (npm includes those whatever "files" says).
 *
 * A folder in "files" means everything in it. tsconfig files inside a
 * folder or glob are left out (they configure the build); naming one
 * exactly in "files" keeps it.
 */
export async function extraFiles(
  packageDir: string,
  outDir: string,
  packageJson: PackageJson,
): Promise<string[]> {
  const listed = packageJson.files ?? [];
  const exact = new Set(listed);
  const patterns = listed.map((pattern) =>
    pattern.includes("*") || pattern.includes("?") || pattern.includes("[")
      ? pattern
      : `{${pattern},${pattern}/**}`,
  );

  const matched =
    patterns.length > 0
      ? await glob(patterns, {
          cwd: packageDir,
          dot: false,
          nodir: true,
          posix: true,
        })
      : [];
  const always = await glob(["README*", "LICENSE*", "LICENCE*", "CHANGELOG*"], {
    cwd: packageDir,
    dot: false,
    nodir: true,
    nocase: true,
    posix: true,
  });

  const relativeOutDir = relative(packageDir, outDir);
  return [...new Set([...matched, ...always])].filter((file) => {
    if (file.startsWith("node_modules/") || file.startsWith(".git/"))
      return false;
    if (
      relativeOutDir &&
      (file === relativeOutDir || file.startsWith(relativeOutDir + "/"))
    )
      return false;
    // package.json is rewritten separately
    if (file === "package.json" || file === "package-lock.json") return false;
    if (/^tsconfig(\..+)?\.json$/.test(basename(file)) && !exact.has(file))
      return false;
    return true;
  });
}
