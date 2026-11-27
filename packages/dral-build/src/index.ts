import { readFile, rm, mkdir, copyFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { extraFiles } from './discover.ts';
import { entryPoints, checkReachedFile } from './reach.ts';
import { compileFile } from './compile.ts';
import { rewritePackageJson } from './rewrite-package-json.ts';
import { handleBinFiles } from './bin-handler.ts';
import { generateDeclarations } from './declarations.ts';
import { extractLoaders, loaderFlagsIn } from './extract-loaders.ts';
import { nodeConfigImports } from './node-config.ts';
import { nodeImportsToEsbuild } from 'node-esm-loader-to-esbuild';

export interface BuildOptions {
  packageDir: string;
  outDir: string;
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
 * Find the package's --import loaders and create an esbuild plugin that
 * applies them, as Node would.
 *
 * Like `node --config-file`, `nodeOptions.import` from node.config.json
 * comes first, then the --import flags of package.json scripts (all
 * scripts, in order). They run in that order in one worker, so their hooks
 * chain as in Node. Each is resolved from the package folder, as Node
 * resolves --import from the working directory: a path ("./register.ts") or
 * a package name ("tsx") alike. A module listed twice runs once.
 *
 * NODE_OPTIONS is not read: it belongs to whoever runs the build, not to
 * the package. Loader flags in it fail the build (see build()).
 */
async function extractLoaderPlugins(
  packageDir: string,
  packageJson: any,
): Promise<import('esbuild').Plugin[]> {
  const specifiers = new Set<string>(await nodeConfigImports(packageDir));
  const scripts = packageJson.scripts;
  if (scripts && typeof scripts === 'object') {
    for (const scriptCommand of Object.values(scripts)) {
      if (typeof scriptCommand !== 'string') continue;
      for (const loader of extractLoaders(scriptCommand)) {
        specifiers.add(loader);
      }
    }
  }

  if (specifiers.size === 0) return [];
  return [nodeImportsToEsbuild([...specifiers], packageDir)];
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
    const references = await Promise.all(next.map(file => compileFile(file, packageDir, outDir, packageJson, target, loaderPlugins)));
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
  await generateDeclarations(packageDir, outDir, files);
  
  // Rewrite the package.json for the output
  await rewritePackageJson(packageDir, outDir);
  
  // Handle bin files (shebang and permissions)
  await handleBinFiles(packageJson, outDir);
  
  return {
    filesCompiled: files.length,
    outDir,
  };
}
