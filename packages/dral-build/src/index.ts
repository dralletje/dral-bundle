import { readFile, rm, mkdir, copyFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { extraFiles } from './discover.ts';
import { entryPoints, checkReachedFile } from './reach.ts';
import { compileItem, outputOf } from './compile.ts';
import type { Item, CompileContext } from './compile.ts';
import { isCodeFile } from './output-names.ts';

export { outputNameFor } from './output-names.ts';
import { plainLoading, hooksLoading } from './loading.ts';
import { rewritePackageJson } from './rewrite-package-json.ts';
import { handleBinFiles } from './bin-handler.ts';
import { generateDeclarations } from './declarations.ts';
import { packageImports, loaderFlagsIn } from 'package-loaders';

/**
 * Where an import outside the package should point in the output instead of
 * where it was written: a specifier to write in place of `specifier`, or
 * undefined to leave it. `fromFile` is the importing file's path in the
 * package (a source file, or the .d.ts written for one: the same folder).
 * Relative and #imports specifiers are the build's own and never get here.
 * A mapped import is written as returned and not followed: what it points
 * at is not part of this package.
 */
export type MapSpecifier = (specifier: string, fromFile: string) => string | undefined;

export interface BuildOptions {
  packageDir: string;
  outDir: string;
  mapSpecifier?: MapSpecifier;
}

export interface BuildSummary {
  filesCompiled: number;
  outDir: string;
}


/**
 * Main build function that orchestrates the compilation process
 */
export async function build(options: BuildOptions): Promise<BuildSummary> {
  const { packageDir, outDir } = options;
  const mapSpecifier: MapSpecifier = options.mapSpecifier ?? (() => undefined);

  // Loaders in NODE_OPTIONS would apply to whatever Node runs, this build
  // included, but the build does not take them for the package's: fail
  // rather than leave it unclear which loaders the output was built with
  const loaderFlags = loaderFlagsIn(process.env.NODE_OPTIONS ?? '');
  if (loaderFlags.length > 0) {
    throw new Error(
      `NODE_OPTIONS has ${loaderFlags.join(', ')}. dral-build does not take loaders from NODE_OPTIONS: put them in node.config.json ("nodeOptions.import") or a package.json script, and unset them in NODE_OPTIONS`,
    );
  }

  // Clean the output directory
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  // A failed build leaves no output: half of one (code without its
  // package.json, say) looks like a build that worked
  try {
    return await compilePackage(packageDir, outDir, mapSpecifier);
  } catch (error) {
    await rm(outDir, { recursive: true, force: true });
    throw error;
  }
}

/** Everything build() does once outDir is empty. */
async function compilePackage(packageDir: string, outDir: string, mapSpecifier: MapSpecifier): Promise<BuildSummary> {
  // Read the target package's package.json
  const packageJsonPath = join(packageDir, 'package.json');
  const packageJsonContent = await readFile(packageJsonPath, 'utf-8');
  const packageJson = JSON.parse(packageJsonContent);
  
  // Validate that the package is ESM
  if (packageJson.type !== 'module') {
    throw new Error('Only ESM packages are supported. Set "type": "module" in package.json.');
  }
  
  // The package's --import loaders (node.config.json, then scripts): files
  // load through them as Node would load them. Without any, from disk.
  const loaderSpecifiers = await packageImports(packageDir, packageJson);
  const loading = loaderSpecifiers.length > 0 ? await hooksLoading(packageDir, loaderSpecifiers) : plainLoading(packageDir);
  const context: CompileContext = { packageDir, outDir, packageJson, loading, mapSpecifier };

  // Write what the entry points reach: each written item reports the items
  // its code references (imports, import.meta.resolve, new URL), written next
  const entries = await entryPoints(packageDir, packageJson);
  for (const entry of entries) {
    await checkReachedFile(packageDir, entry.path, `${entry.from} points at`);
  }
  // By output path: one file is written once, whoever reaches it
  const written = new Map<string, Item>();
  let next: Item[] = entries.map((entry) => isCodeFile(entry.path) ? { kind: 'code', path: entry.path } : { kind: 'asset', path: entry.path });
  try {
    while (next.length > 0) {
      const wave = new Map<string, Item>();
      for (const item of next) {
        const output = outputOf(item);
        const earlier = written.get(output) ?? wave.get(output);
        if (earlier === undefined) {
          wave.set(output, item);
        } else if (earlier.kind !== item.kind || earlier.path !== item.path) {
          throw new Error(`${output} would be written twice: for ${earlier.path} (${earlier.kind}) and for ${item.path} (${item.kind})`);
        }
      }
      for (const [output, item] of wave) written.set(output, item);
      const references = await Promise.all([...wave.values()].map((item) => compileItem(item, context)));
      next = references.flat().filter((item) => !written.has(outputOf(item)) || written.get(outputOf(item))!.path !== item.path || written.get(outputOf(item))!.kind !== item.kind);
    }
  } finally {
    await loading.close();
  }

  // The package's own files the build wrote, compiled or copied
  const reached = new Set<string>();
  for (const item of written.values()) {
    if (item.kind !== 'module') reached.add(item.path);
  }
  const files = [...reached].sort();

  // Copy extras ("files", README, LICENSE, CHANGELOG) as they are. One the
  // build also compiles would ship two different versions of a file: fail.
  const extras = await extraFiles(packageDir, outDir, packageJson);
  const compiledExtras = extras.filter((file) => reached.has(file) && isCodeFile(file));
  if (compiledExtras.length > 0) {
    throw new Error(`"files" in package.json lists files the build compiles: ${compiledExtras.join(', ')}. "files" is for extra files copied as they are; the build already includes what main, bin and exports reach`);
  }
  for (const file of extras) {
    if (reached.has(file)) continue;
    await mkdir(dirname(join(outDir, file)), { recursive: true });
    await copyFile(join(packageDir, file), join(outDir, file));
  }

  // Generate TypeScript declarations
  await generateDeclarations(packageDir, outDir, files, packageJson, mapSpecifier);
  
  // Rewrite the package.json for the output
  await rewritePackageJson(packageDir, outDir);
  
  // Handle bin files (shebang and permissions)
  await handleBinFiles(packageJson, outDir);
  
  return {
    filesCompiled: written.size,
    outDir,
  };
}
