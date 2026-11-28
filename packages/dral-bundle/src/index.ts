import { readFile, rm, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { build } from '@dral/build';
import { readPackageJson } from 'package-json';
import { planWorkspace } from 'workspace-plan';
import { vendoredImports } from './vendored-imports.ts';

export interface BundleOptions {
  packageDir: string;
  outDir: string;
}

export interface BundleSummary {
  filesCompiled: number;
  vendoredPackages: string[];
  outDir: string;
}

/** A JSON object (not an array, not null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The JSON object in a file, as it is (its key order kept, no schema). */
async function readJsonObject(path: string): Promise<Record<string, unknown>> {
  const json: unknown = JSON.parse(await readFile(path, 'utf-8'));
  if (!isRecord(json)) throw new Error(`${path}: not a JSON object`);
  return json;
}

/**
 * Bundle a package in a pnpm workspace into one publishable package: the
 * package compiled by dral-build, with every private workspace package it
 * reaches compiled into `vendor/<name>/` and its imports pointed there, and
 * a package.json that depends on what those need instead (see
 * workspace-plan).
 *
 * Without workspace dependencies it is dral-build's build().
 */
export async function bundle(options: BundleOptions): Promise<BundleSummary> {
  const { packageDir, outDir } = options;

  const packageJson = await readPackageJson(packageDir);
  console.log(`Bundling ${packageJson.name || packageDir}...`);

  const plan = await planWorkspace(packageDir);
  if (plan.kind === 'standalone') {
    console.log(`  No workspace dependencies found, using dral-build directly`);
    const buildSummary = await build({ packageDir, outDir });
    return { filesCompiled: buildSummary.filesCompiled, vendoredPackages: [], outDir };
  }

  console.log(`  Workspace root: ${plan.workspaceRoot}`);
  const vendoredNames: string[] = plan.vendored.map((member) => member.name);
  if (vendoredNames.length > 0) {
    console.log(`  Vendoring: ${vendoredNames.join(', ')}`);
  }

  // The package first: build() empties outDir
  console.log(`  Compiling ${packageJson.name || 'target'}...`);
  const buildSummary = await build({
    packageDir,
    outDir,
    mapSpecifier: vendoredImports('', plan.vendored),
  });

  for (const member of plan.vendored) {
    const outputFolder = posix.join('vendor', member.name);
    try {
      await build({
        packageDir: member.dir,
        outDir: join(outDir, outputFolder),
        mapSpecifier: vendoredImports(outputFolder, plan.vendored),
      });
    } catch (error) {
      // As build() does: a failed bundle leaves no output, not the package
      // without the vendored packages it imports
      await rm(outDir, { recursive: true, force: true });
      throw new Error(
        `Failed to compile private workspace dependency "${member.name}" from ${member.dir}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        { cause: error },
      );
    }

    // Its package.json stays: it gives its files "type" and "imports". Its
    // dependencies are installed through the bundle's own package.json.
    const vendoredPackageJsonPath = join(outDir, outputFolder, 'package.json');
    let vendoredPackageJson = await readJsonObject(vendoredPackageJsonPath);
    delete vendoredPackageJson.dependencies;
    await writeFile(vendoredPackageJsonPath, JSON.stringify(vendoredPackageJson, null, 2) + '\n', 'utf-8');
  }

  const outputPackageJsonPath = join(outDir, 'package.json');
  let outputPackageJson = await readJsonObject(outputPackageJsonPath);
  outputPackageJson.dependencies = Object.fromEntries(plan.dependencies);
  // Only present when there is something in them, as npm writes them
  for (const field of ['peerDependencies', 'peerDependenciesMeta', 'optionalDependencies'] as const) {
    if (plan[field].size > 0) {
      outputPackageJson[field] = Object.fromEntries(plan[field]);
    } else {
      delete outputPackageJson[field];
    }
  }
  await writeFile(outputPackageJsonPath, JSON.stringify(outputPackageJson, null, 2) + '\n', 'utf-8');

  return { filesCompiled: buildSummary.filesCompiled, vendoredPackages: vendoredNames, outDir };
}
