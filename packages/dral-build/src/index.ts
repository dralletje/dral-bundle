import { readFile, rm, mkdir, copyFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { extraFiles } from './discover.ts';
import { entryPoints, checkReachedFile } from './reach.ts';
import { compileFile } from './compile.ts';
import { rewritePackageJson } from './rewrite-package-json.ts';
import { handleBinFiles } from './bin-handler.ts';
import { generateDeclarations } from './declarations.ts';
import { packageImports, loaderFlagsIn } from 'package-loaders';
import { nodeImportsToEsbuild } from 'node-hooks-to-esbuild';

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
 * Parse engines.node field to determine esbuild target.
 * Extracts the major version from constraints like ">=18", ">=20.0.0", "^18", etc.
 */
function getNodeTarget(packageJson: any): string {
  const engines = packageJson.engines;
  if (!engines || !engines.node) return 'esnext';
  
  const nodeConstraint = String(engines.node);
  // Extract the first version number from the constraint
  const match = nodeConstraint.match(/(\d+)/);
  if (!match) return 'esnext';
  
  return `node${match[1]}`;
}

/**
 * An esbuild plugin applying the --import loaders Node would apply to the
 * package (see package-loaders: node.config.json first, then scripts), in
 * one chain, resolved from the package folder.
 */
async function extractLoaderPlugins(
  packageDir: string,
  packageJson: any,
): Promise<import('esbuild').Plugin[]> {
  const specifiers = await packageImports(packageDir, packageJson);
  if (specifiers.length === 0) return [];
  return [nodeImportsToEsbuild(specifiers, packageDir)];
}

/** Files that go through esbuild, as opposed to being copied as they are. */
function isCompiled(file: string): boolean {
  return /\.(tsx?|jsx|[mc]?js)$/.test(file) && !file.endsWith('.d.ts');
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
  
  // Determine the esbuild target based on engines.node
  const target = getNodeTarget(packageJson);
  
  // Extract loader plugins from package.json scripts
  const loaderPlugins = await extractLoaderPlugins(packageDir, packageJson);
  
  // Compile what the entry points reach: each compiled file reports the
  // files it references (imports, new URL), which are compiled next
  const entries = await entryPoints(packageDir, packageJson);
  for (const entry of entries) {
    await checkReachedFile(packageDir, entry.path, `${entry.from} points at`);
  }
  const reached = new Set<string>();
  let next = [...new Set(entries.map((entry) => entry.path))];
  while (next.length > 0) {
    for (const file of next) reached.add(file);
    const references = await Promise.all(next.map(file => compileFile(file, packageDir, outDir, packageJson, target, loaderPlugins, mapSpecifier)));
    next = [...new Set(references.flat())].filter((file) => !reached.has(file));
  }
  const files = [...reached].sort();

  // Copy extras ("files", README, LICENSE, CHANGELOG) as they are. One the
  // build also compiles would ship two different versions of a file: fail.
  const extras = await extraFiles(packageDir, outDir, packageJson);
  const compiledExtras = extras.filter((file) => reached.has(file) && isCompiled(file));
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
    filesCompiled: files.length,
    outDir,
  };
}
