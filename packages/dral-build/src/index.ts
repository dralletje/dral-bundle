import { readFile, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { discoverFiles } from './discover.ts';
import { compileFile } from './compile.ts';
import { rewritePackageJson } from './rewrite-package-json.ts';
import { handleBinFiles } from './bin-handler.ts';
import { generateDeclarations } from './declarations.ts';
import { extractLoaders } from './extract-loaders.ts';
import { nodeRegisterToEsbuild } from 'node-esm-loader-to-esbuild';

export interface BuildOptions {
  packageDir: string;
  outDir: string;
}

/** Toggle to fail the build when any .d.ts file is missing. */
const STRICT_DECLARATIONS = false;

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
 * Scan all scripts in package.json for --import flags, resolve the loader
 * paths relative to the package directory, and create esbuild plugins from
 * each register file.
 */
async function extractLoaderPlugins(
  packageDir: string,
  packageJson: any,
): Promise<import('esbuild').Plugin[]> {
  const scripts = packageJson.scripts;
  if (!scripts || typeof scripts !== 'object') return [];

  // Collect all unique loader paths from all scripts
  const allLoaderPaths = new Set<string>();
  for (const scriptCommand of Object.values(scripts)) {
    if (typeof scriptCommand !== 'string') continue;
    const loaders = extractLoaders(scriptCommand);
    for (const loader of loaders) {
      allLoaderPaths.add(loader);
    }
  }

  if (allLoaderPaths.size === 0) return [];

  // Resolve each loader path relative to the package directory and
  // create esbuild plugins
  const pluginArrays = await Promise.all(
    [...allLoaderPaths].map(loaderPath => {
      const absolutePath = join(packageDir, loaderPath);
      return nodeRegisterToEsbuild(absolutePath);
    }),
  );

  return pluginArrays.flat();
}

/**
 * Main build function that orchestrates the compilation process
 */
export async function build(options: BuildOptions): Promise<BuildSummary> {
  const { packageDir, outDir } = options;
  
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
  
  // Discover all source files
  const files = await discoverFiles(packageDir, outDir, packageJson);
  
  // Determine the esbuild target based on engines.node
  const target = getNodeTarget(packageJson);
  
  // Extract loader plugins from package.json scripts
  const loaderPlugins = await extractLoaderPlugins(packageDir, packageJson);
  
  // Compile each file in parallel
  await Promise.all(files.map(file => compileFile(file, packageDir, outDir, target, loaderPlugins)));
  
  // Generate TypeScript declarations
  await generateDeclarations(packageDir, outDir, files, STRICT_DECLARATIONS);
  
  // Rewrite the package.json for the output
  await rewritePackageJson(packageDir, outDir);
  
  // Handle bin files (shebang and permissions)
  await handleBinFiles(packageJson, outDir);
  
  return {
    filesCompiled: files.length,
    outDir,
  };
}
