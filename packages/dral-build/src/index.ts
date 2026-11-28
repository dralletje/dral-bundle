import { rm, mkdir, copyFile, chmod } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join, dirname, relative, resolve, isAbsolute } from "node:path";
import { packageImports, loaderFlagsIn } from "package-loaders";
import { readPackageJson } from "package-json";
import { extraFiles } from "./discover.ts";
import { entryPoints, checkReachedFile, binFiles } from "./reach.ts";
import { compileItem, outputOf } from "./compile.ts";
import type { Item, CompileContext } from "./compile.ts";
import { isCodeFile, outputNameFor } from "./output-names.ts";
import { plainLoading, hooksLoading } from "./loading.ts";
import { rewritePackageJson } from "./rewrite-package-json.ts";
import { generateDeclarations } from "./declarations.ts";

export { outputNameFor } from "./output-names.ts";

/**
 * Where an import outside the package should point in the output instead of
 * where it was written: a specifier to write in place of `specifier`, or
 * undefined to leave it. `fromFile` is the importing file's path in the
 * package (a source file, or the .d.ts written for one: the same folder).
 * Relative and #imports specifiers are the build's own and never get here.
 * A mapped import is written as returned and not followed: what it points
 * at is not part of this package.
 */
export type MapSpecifier = (
  specifier: string,
  fromFile: string,
) => string | undefined;

export interface BuildOptions {
  packageDir: string;
  outDir: string;
  mapSpecifier?: MapSpecifier;
}

export interface BuildSummary {
  /** Code files written: compiled sources and loader modules (not copied files). */
  filesCompiled: number;
  outDir: string;
}

/**
 * Throw when emptying `outDir` would delete the package itself: outDir is
 * the package folder or a folder above it.
 */
function checkOutDir(packageDir: string, outDir: string): void {
  const fromOut = relative(resolve(outDir), resolve(packageDir));
  if (fromOut === "" || (!fromOut.startsWith("..") && !isAbsolute(fromOut))) {
    throw new Error(
      `The output folder ${outDir} holds the package (${packageDir}); the build empties it first, so that would delete the package. Pick a folder inside or next to the package, like ${join(packageDir, "out")}`,
    );
  }
}

/** `fn` over `items`, at most `limit` at a time, results in the order of `items`. */
async function mapConcurrently<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  let results: R[] = [];
  // One iterator shared by every worker: each takes the next item
  const queue = items.entries();
  const worker = async () => {
    for (const [index, item] of queue) results[index] = await fn(item);
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

/**
 * Compile the package in `packageDir` into `outDir`: what its entry points
 * reach, types stripped and through its own loaders, with declarations and a
 * package.json for publishing. `outDir` is emptied first; a failed build
 * leaves no output.
 */
export async function build(options: BuildOptions): Promise<BuildSummary> {
  const { packageDir, outDir } = options;
  const mapSpecifier: MapSpecifier = options.mapSpecifier ?? (() => undefined);
  checkOutDir(packageDir, outDir);

  // They would apply to this build too, so it would be unclear which loaders the output was built with
  const loaderFlags = loaderFlagsIn(process.env.NODE_OPTIONS ?? "");
  if (loaderFlags.length > 0) {
    throw new Error(
      `NODE_OPTIONS has ${loaderFlags.join(", ")}. dral-build does not take loaders from NODE_OPTIONS: put them in node.config.json ("nodeOptions.import") or a package.json script, and unset them in NODE_OPTIONS`,
    );
  }

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  try {
    return await compilePackage(packageDir, outDir, mapSpecifier);
  } catch (error) {
    await rm(outDir, { recursive: true, force: true });
    throw error;
  }
}

/** Everything build() does once outDir is empty. */
async function compilePackage(
  packageDir: string,
  outDir: string,
  mapSpecifier: MapSpecifier,
): Promise<BuildSummary> {
  const packageJson = await readPackageJson(packageDir);
  if (packageJson.type !== "module") {
    throw new Error(
      'Only ESM packages are supported. Set "type": "module" in package.json.',
    );
  }

  const bins = binFiles(packageJson);
  const loaderSpecifiers = await packageImports(packageDir, packageJson);
  // By output path: a file is written once, whoever reaches it
  let written = new Map<string, Item>();
  {
    await using loading =
      loaderSpecifiers.length > 0
        ? await hooksLoading(packageDir, loaderSpecifiers)
        : plainLoading(packageDir);
    const context: CompileContext = {
      packageDir,
      outDir,
      packageJson,
      loading,
      mapSpecifier,
      binFiles: new Set(bins.map((bin) => bin.path)),
    };

    const entries = await entryPoints(packageDir, packageJson);
    for (const entry of entries) {
      await checkReachedFile(packageDir, entry.path, `${entry.from} points at`);
    }
    let next: Item[] = entries.map((entry) =>
      isCodeFile(entry.path)
        ? { kind: "code", path: entry.path }
        : { kind: "asset", path: entry.path },
    );
    while (next.length > 0) {
      let wave = new Map<string, Item>();
      for (const item of next) {
        const output = outputOf(item);
        const earlier = written.get(output) ?? wave.get(output);
        if (earlier === undefined) {
          wave.set(output, item);
        } else if (earlier.kind !== item.kind || earlier.path !== item.path) {
          throw new Error(
            `${output} would be written twice: for ${earlier.path} (${earlier.kind}) and for ${item.path} (${item.kind})`,
          );
        }
      }
      for (const [output, item] of wave) written.set(output, item);
      const references = await mapConcurrently(
        [...wave.values()],
        availableParallelism(),
        (item) => compileItem(item, context),
      );
      next = references.flat().filter((item) => {
        const earlier = written.get(outputOf(item));
        return (
          earlier === undefined ||
          earlier.path !== item.path ||
          earlier.kind !== item.kind
        );
      });
    }
  }

  let reached = new Set<string>();
  for (const item of written.values()) {
    if (item.kind !== "module") reached.add(item.path);
  }

  // A file both compiled and listed in "files" would ship in two versions
  const extras = await extraFiles(packageDir, outDir, packageJson);
  const compiledExtras = extras.filter(
    (file) => reached.has(file) && isCodeFile(file),
  );
  if (compiledExtras.length > 0) {
    throw new Error(
      `"files" in package.json lists files the build compiles: ${compiledExtras.join(", ")}. "files" is for extra files copied as they are; the build already includes what main, bin and exports reach`,
    );
  }
  for (const file of extras) {
    if (reached.has(file)) continue;
    await mkdir(dirname(join(outDir, file)), { recursive: true });
    await copyFile(join(packageDir, file), join(outDir, file));
  }

  await generateDeclarations(
    packageDir,
    outDir,
    [...reached].sort(),
    packageJson,
    mapSpecifier,
  );
  await rewritePackageJson(packageDir, outDir);
  for (const bin of bins) {
    await chmod(join(outDir, outputNameFor(bin.path)), 0o755);
  }

  return {
    filesCompiled: [...written.values()].filter((item) => item.kind !== "asset")
      .length,
    outDir,
  };
}
