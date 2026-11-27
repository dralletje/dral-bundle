import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from '@dral/build';
import { findWorkspaceRoot, discoverWorkspaceMembers } from './workspace.ts';
import { resolveWorkspaceDeps } from './resolve-deps.ts';
import { checkVersionConflicts, mergeExternalDeps } from './version-check.ts';
import { vendorDeps } from './vendor.ts';

export interface BundleOptions {
  packageDir: string;
  outDir: string;
}

export interface BundleSummary {
  filesCompiled: number;
  vendoredPackages: string[];
  outDir: string;
}

/**
 * Check if a package.json has any workspace: dependencies
 * @param pkgJson - The package.json object
 * @returns true if any dependency uses the workspace: protocol
 */
function hasWorkspaceDeps(pkgJson: any): boolean {
  const dependencies = pkgJson.dependencies || {};

  for (const [, depVersion] of Object.entries(dependencies)) {
    if (typeof depVersion === 'string' && depVersion.startsWith('workspace:')) {
      return true;
    }
  }

  return false;
}

/**
 * Bundle a package in a pnpm workspace, compiling it and vendoring
 * its private workspace dependencies into a single distributable package.
 *
 * If the package has no workspace dependencies, this acts as a drop-in
 * replacement for dral-compile's build() function.
 */
export async function bundle(options: BundleOptions): Promise<BundleSummary> {
  const { packageDir, outDir } = options;

  // 1. Read target package.json
  const packageJsonPath = join(packageDir, 'package.json');
  const packageJsonContent = await readFile(packageJsonPath, 'utf-8');
  const targetPkgJson = JSON.parse(packageJsonContent);

  console.log(`Bundling ${targetPkgJson.name || packageDir}...`);

  // 2. Check if package has workspace dependencies
  if (!hasWorkspaceDeps(targetPkgJson)) {
    console.log(`  No workspace dependencies found, using dral-compile directly`);
    const buildSummary = await build({ packageDir, outDir });
    return {
      filesCompiled: buildSummary.filesCompiled,
      vendoredPackages: [],
      outDir,
    };
  }

  // 3. Discover workspace members
  const workspaceRoot = findWorkspaceRoot(packageDir);
  if (!workspaceRoot) {
    throw new Error(
      `Package has workspace: dependencies but no pnpm-workspace.yaml was found ` +
      `in any parent directory of ${packageDir}.`
    );
  }
  console.log(`  Workspace root: ${workspaceRoot}`);

  const members = await discoverWorkspaceMembers(workspaceRoot);
  console.log(`  Found ${members.size} workspace members`);

  // 3.5. Validate that the target package is itself a member of the workspace
  if (!members.has(targetPkgJson.name)) {
    throw new Error(
      `Package "${targetPkgJson.name}" has workspace: dependencies but is not listed as a member of the workspace at ${workspaceRoot}. Add it to pnpm-workspace.yaml.`
    );
  }

  // 4. Resolve transitive workspace dependencies
  const workspaceDeps = resolveWorkspaceDeps(targetPkgJson, members);
  if (workspaceDeps.length > 0) {
    console.log(`  Workspace dependencies: ${workspaceDeps.map(d => d.packageJson.name).join(', ')}`);
  }



  // 5. Check for version conflicts among external dependencies
  checkVersionConflicts(targetPkgJson, workspaceDeps);
  const mergedExternalDeps = mergeExternalDeps(targetPkgJson, workspaceDeps);

  // 6. Compile the target package with dral-compile
  console.log(`  Compiling ${targetPkgJson.name || 'target'}...`);
  const buildSummary = await build({ packageDir, outDir });

  // 7. Vendor private workspace dependencies
  const vendoredPackages = await vendorDeps({
    outDir,
    workspaceDeps,
    targetPkgJson,
    mergedExternalDeps,
  });

  if (vendoredPackages.length > 0) {
    console.log(`  Vendored: ${vendoredPackages.join(', ')}`);
  }

  return {
    filesCompiled: buildSummary.filesCompiled,
    vendoredPackages,
    outDir,
  };
}
