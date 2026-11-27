import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname, relative } from 'node:path';
import { glob } from 'glob';
import { build } from '@dral/build';
import type { WorkspaceMember } from './workspace.ts';

export interface VendorOptions {
  outDir: string;
  workspaceDeps: WorkspaceMember[];
  targetPkgJson: any;
  mergedExternalDeps: Record<string, string>;
}

/**
 * Vendor private workspace dependencies into the output directory.
 *
 * This function:
 * 1. Compiles each private workspace dependency into outDir/vendor/<package-name>/
 * 2. Rewrites imports in all .js and .d.ts files to point to vendored packages
 * 3. Updates the output package.json to remove vendored deps and merge external deps
 *
 * @param options - Vendoring options
 * @returns Array of vendored package names
 */
export async function vendorDeps(options: VendorOptions): Promise<string[]> {
  const { outDir, workspaceDeps, targetPkgJson, mergedExternalDeps } = options;

  // Filter to only private workspace dependencies
  const privateDeps = workspaceDeps.filter(
    (dep) => dep.packageJson.private === true
  );

  const vendoredPackageNames: string[] = [];

  // Compile each private dependency
  for (const dep of privateDeps) {
    const vendorOutDir = join(outDir, 'vendor', dep.packageJson.name);
    try {
      await build({
        packageDir: dep.dir,
        outDir: vendorOutDir,
      });
      vendoredPackageNames.push(dep.packageJson.name);
    } catch (error) {
      throw new Error(
        `Failed to compile private workspace dependency "${dep.packageJson.name}" ` +
          `from ${dep.dir} to ${vendorOutDir}: ${
            error instanceof Error ? error.message : String(error)
          }`
      );
    }
  }

  // Clean up workspace:* references in vendored package.json files
  // and remove dependencies that are themselves vendored
  const vendoredSet = new Set(vendoredPackageNames);
  for (const name of vendoredPackageNames) {
    const vendorPkgJsonPath = join(outDir, 'vendor', name, 'package.json');
    try {
      const content = await readFile(vendorPkgJsonPath, 'utf-8');
      const pkgJson = JSON.parse(content);
      if (pkgJson.dependencies) {
        const cleanedDeps: Record<string, string> = {};
        for (const [depName, depVersion] of Object.entries(pkgJson.dependencies)) {
          // Remove vendored deps entirely — they're resolved via relative imports
          if (vendoredSet.has(depName)) continue;
          // Resolve workspace:* for any remaining workspace deps
          if (typeof depVersion === 'string' && depVersion.startsWith('workspace:')) {
            // These are external deps that happen to use workspace protocol
            // They shouldn't appear here since dral-compile passes them through,
            // but clean them up just in case
            continue;
          }
          cleanedDeps[depName] = depVersion as string;
        }
        pkgJson.dependencies = Object.keys(cleanedDeps).length > 0 ? cleanedDeps : undefined;
        if (pkgJson.dependencies === undefined) delete pkgJson.dependencies;
      }
      await writeFile(vendorPkgJsonPath, JSON.stringify(pkgJson, null, 2) + '\n', 'utf-8');
    } catch {
      // If we can't read/write the vendor package.json, it's not critical
    }
  }

  // Build a map of vendored package names to their entry points
  const vendoredPackages = await buildVendoredPackagesMap(
    outDir,
    vendoredPackageNames
  );

  // Rewrite imports in all .js and .d.ts files
  await rewriteImportsInOutput(outDir, vendoredPackages);

  // Rewrite #workspace/ imports in vendored files to relative paths
  await rewriteVendoredCrossImports(outDir, vendoredPackages);

  // Rewrite the output package.json
  await rewritePackageJson(
    outDir,
    targetPkgJson,
    workspaceDeps,
    vendoredPackageNames,
    mergedExternalDeps
  );

  return vendoredPackageNames;
}

/**
 * Build a map of vendored package names to their entry point paths (relative to outDir).
 * Also validates that packages don't already use #workspace/ imports.
 *
 * @param outDir - The output directory
 * @param vendoredPackageNames - List of vendored package names
 * @returns Map from package name to entry point path relative to outDir
 */
async function buildVendoredPackagesMap(
  outDir: string,
  vendoredPackageNames: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();

  for (const packageName of vendoredPackageNames) {
    const vendorPkgJsonPath = join(outDir, 'vendor', packageName, 'package.json');

    try {
      const content = await readFile(vendorPkgJsonPath, 'utf-8');
      const packageJson = JSON.parse(content);

      // Check if package already uses #workspace/ imports
      if (packageJson.imports && typeof packageJson.imports === 'object') {
        for (const importKey of Object.keys(packageJson.imports)) {
          if (importKey.startsWith('#workspace/')) {
            throw new Error(
              `Package "${packageName}" already defines "#workspace/" imports in package.json. ` +
              `This conflicts with dral-bundle's vendoring.`
            );
          }
        }
      }

      // Determine the entry point
      let entryPoint: string | undefined;

      // Try exports["."].default first
      if (
        packageJson.exports &&
        typeof packageJson.exports === 'object' &&
        packageJson.exports['.']
      ) {
        const exportsRoot = packageJson.exports['.'];
        if (typeof exportsRoot === 'object' && exportsRoot.default) {
          entryPoint = exportsRoot.default;
        } else if (typeof exportsRoot === 'string') {
          entryPoint = exportsRoot;
        }
      }

      // Fall back to main
      if (!entryPoint && packageJson.main) {
        entryPoint = packageJson.main;
      }

      if (!entryPoint) {
        throw new Error(
          `Could not determine entry point for vendored package "${packageName}". ` +
            `No exports["."] or main field found in ${vendorPkgJsonPath}`
        );
      }

      // Store the path relative to outDir
      const relativeEntryPoint = join('vendor', packageName, entryPoint);
      map.set(packageName, relativeEntryPoint);
    } catch (error) {
      throw new Error(
        `Failed to read or parse package.json for vendored package "${packageName}" ` +
          `at ${vendorPkgJsonPath}: ${
            error instanceof Error ? error.message : String(error)
          }`
      );
    }
  }

  return map;
}

/**
 * Rewrite imports in all .js and .d.ts files in the output directory.
 *
 * @param outDir - The output directory
 * @param vendoredPackages - Map from package name to entry point path relative to outDir
 */
async function rewriteImportsInOutput(
  outDir: string,
  vendoredPackages: Map<string, string>
): Promise<void> {
  // Find all .js and .d.ts files
  const jsFiles = await glob('**/*.{js,d.ts}', {
    cwd: outDir,
    absolute: true,
  });

  for (const filePath of jsFiles) {
    await rewriteImportsInFile(filePath, outDir, vendoredPackages);
  }
}

/**
 * Rewrite imports in a single file.
 *
 * @param filePath - Absolute path to the file
 * @param outDir - Absolute path to the output directory
 * @param vendoredPackages - Map from package name to entry point path relative to outDir
 */
async function rewriteImportsInFile(
  filePath: string,
  outDir: string,
  vendoredPackages: Map<string, string>
): Promise<void> {
  try {
    const content = await readFile(filePath, 'utf-8');

    // Match import/export statements with string specifiers
    // Handles: from 'pkg', import('pkg'), import 'pkg', export ... from 'pkg'
    const importRegex =
      /(?:from\s+|import\s*\(\s*|import\s+|export\s+[^'"]*from\s+)(['"])([^'"]+)\1/g;

    const newContent = content.replace(importRegex, (fullMatch, quote, specifier) => {
      // Check if this specifier matches a vendored package
      const replacement = resolveVendoredImport(
        specifier,
        filePath,
        outDir,
        vendoredPackages
      );

      if (replacement) {
        // Replace the specifier within the match, keeping the surrounding syntax
        return fullMatch.replace(`${quote}${specifier}${quote}`, `${quote}${replacement}${quote}`);
      }

      return fullMatch;
    });

    // Write back if modified
    if (newContent !== content) {
      await writeFile(filePath, newContent, 'utf-8');
    }
  } catch (error) {
    throw new Error(
      `Failed to rewrite imports in ${filePath}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

/**
 * Resolve a vendored import specifier to a #workspace/ specifier.
 *
 * @param specifier - The import specifier (e.g., 'package-name' or 'package-name/sub/path')
 * @param importingFilePath - Absolute path to the file doing the importing (unused, kept for compatibility)
 * @param outDir - Absolute path to the output directory (unused, kept for compatibility)
 * @param vendoredPackages - Map from package name to entry point path relative to outDir (unused, kept for compatibility)
 * @returns #workspace/ specifier for the vendored package, or undefined if not a vendored import
 */
function resolveVendoredImport(
  specifier: string,
  importingFilePath: string,
  outDir: string,
  vendoredPackages: Map<string, string>
): string | undefined {
  // Skip if it's a relative or absolute import
  if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('node:')) {
    return undefined;
  }

  // Check for scoped packages (@scope/name)
  let packageName: string | undefined;
  let subPath: string | undefined;

  if (specifier.startsWith('@')) {
    // Scoped package
    const parts = specifier.split('/');
    if (parts.length >= 2) {
      packageName = `${parts[0]}/${parts[1]}`;
      if (parts.length > 2) {
        subPath = parts.slice(2).join('/');
      }
    }
  } else {
    // Non-scoped package
    const parts = specifier.split('/');
    packageName = parts[0];
    if (parts.length > 1) {
      subPath = parts.slice(1).join('/');
    }
  }

  if (!packageName || !vendoredPackages.has(packageName)) {
    return undefined;
  }

  // Return #workspace/ specifier
  if (subPath) {
    return `#workspace/${packageName}/${subPath}`;
  }

  return `#workspace/${packageName}`;
}

/**
 * Rewrite #workspace/ imports in vendored files to relative paths.
 *
 * After rewriteImportsInOutput() converts bare imports to #workspace/ aliases,
 * vendored files contain #workspace/ imports. This function finds all such imports
 * in vendored .js and .d.ts files and rewrites them to direct relative paths
 * pointing to the other vendored packages' entry points.
 *
 * @param outDir - The output directory
 * @param vendoredPackages - Map from package name to entry point path relative to outDir
 */
async function rewriteVendoredCrossImports(
  outDir: string,
  vendoredPackages: Map<string, string>
): Promise<void> {
  // Find all .js and .d.ts files in the vendor directory
  const vendorFiles = await glob('vendor/**/*.{js,d.ts}', {
    cwd: outDir,
    absolute: true,
  });

  for (const filePath of vendorFiles) {
    try {
      const content = await readFile(filePath, 'utf-8');

      // Match #workspace/ imports
      const workspaceImportRegex =
        /(?:from\s+|import\s*\(\s*|import\s+|export\s+[^'"]*from\s+)(['"])#workspace\/([^'"]+)\1/g;

      let newContent = content;
      let hasChanges = false;

      newContent = newContent.replace(workspaceImportRegex, (fullMatch, quote, specifier) => {
        // specifier is like "package-name" or "package-name/sub/path"
        // Extract the package name
        let packageName: string;
        let subPath: string | undefined;

        if (specifier.startsWith('@')) {
          // Scoped package
          const parts = specifier.split('/');
          if (parts.length >= 2) {
            packageName = `${parts[0]}/${parts[1]}`;
            if (parts.length > 2) {
              subPath = parts.slice(2).join('/');
            }
          } else {
            // Invalid scoped package, skip
            return fullMatch;
          }
        } else {
          // Non-scoped package
          const parts = specifier.split('/');
          packageName = parts[0];
          if (parts.length > 1) {
            subPath = parts.slice(1).join('/');
          }
        }

        // Look up the entry point for this package
        const entryPoint = vendoredPackages.get(packageName);
        if (!entryPoint) {
          // Package not found, skip
          return fullMatch;
        }

        // Calculate relative path from the importing file to the entry point
        const importingDir = dirname(filePath);
        const entryPointAbsolute = join(outDir, entryPoint);
        let relativePath = relative(importingDir, entryPointAbsolute);

        // Ensure the relative path starts with ./
        if (!relativePath.startsWith('.')) {
          relativePath = `./${relativePath}`;
        }

        // Normalize path separators to forward slashes
        relativePath = relativePath.replace(/\\/g, '/');

        // If there's a subPath, append it
        if (subPath) {
          relativePath = `${relativePath}/${subPath}`;
        }

        // Replace the specifier within the match, keeping the surrounding syntax
        return fullMatch.replace(`${quote}#workspace/${specifier}${quote}`, `${quote}${relativePath}${quote}`);
      });

      // Write back if modified
      if (newContent !== content) {
        await writeFile(filePath, newContent, 'utf-8');
      }
    } catch (error) {
      throw new Error(
        `Failed to rewrite vendored cross-imports in ${filePath}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
}

/**
 * Rewrite the output package.json to remove vendored deps, merge external deps,
 * and add #workspace/ imports field.
 *
 * @param outDir - The output directory
 * @param targetPkgJson - The target package's original package.json
 * @param workspaceDeps - All transitive workspace dependencies
 * @param vendoredPackageNames - List of vendored package names
 * @param mergedExternalDeps - Pre-merged external dependencies
 */
async function rewritePackageJson(
  outDir: string,
  targetPkgJson: any,
  workspaceDeps: WorkspaceMember[],
  vendoredPackageNames: string[],
  mergedExternalDeps: Record<string, string>
): Promise<void> {
  const packageJsonPath = join(outDir, 'package.json');

  try {
    const content = await readFile(packageJsonPath, 'utf-8');
    const packageJson = JSON.parse(content);

    // Start with merged external deps
    const newDependencies: Record<string, string> = {
      ...mergedExternalDeps,
    };

    // Add non-private workspace deps with resolved versions
    const vendoredSet = new Set(vendoredPackageNames);

    for (const dep of workspaceDeps) {
      // Skip vendored (private) packages
      if (vendoredSet.has(dep.packageJson.name)) {
        continue;
      }

      // Resolve workspace:* to ^<version>
      const version = dep.packageJson.version;
      if (!version) {
        throw new Error(
          `Workspace dependency "${dep.packageJson.name}" has no version field`
        );
      }

      newDependencies[dep.packageJson.name] = `^${version}`;
    }

    // Update the package.json
    packageJson.dependencies = newDependencies;

    // Build the imports field for vendored packages
    const importsField: Record<string, string> = {};

    // First, preserve any existing imports from the target package
    if (targetPkgJson.imports && typeof targetPkgJson.imports === 'object') {
      Object.assign(importsField, targetPkgJson.imports);
    }

    // Add #workspace/ mappings for each vendored package
    for (const packageName of vendoredPackageNames) {
      const vendorPkgJsonPath = join(outDir, 'vendor', packageName, 'package.json');
      try {
        const vendorContent = await readFile(vendorPkgJsonPath, 'utf-8');
        const vendorPkgJson = JSON.parse(vendorContent);

        // Determine the entry point
        let entryPoint: string | undefined;

        // Try exports["."].default first
        if (
          vendorPkgJson.exports &&
          typeof vendorPkgJson.exports === 'object' &&
          vendorPkgJson.exports['.']
        ) {
          const exportsRoot = vendorPkgJson.exports['.'];
          if (typeof exportsRoot === 'object' && exportsRoot.default) {
            entryPoint = exportsRoot.default;
          } else if (typeof exportsRoot === 'string') {
            entryPoint = exportsRoot;
          }
        }

        // Fall back to main
        if (!entryPoint && vendorPkgJson.main) {
          entryPoint = vendorPkgJson.main;
        }

        if (!entryPoint) {
          throw new Error(
            `Could not determine entry point for vendored package "${packageName}"`
          );
        }

        // Normalize the entry point path (remove leading ./)
        const normalizedEntryPoint = entryPoint.startsWith('./') ? entryPoint.slice(2) : entryPoint;

        // Add the import mapping
        const importPath = `./vendor/${packageName}/${normalizedEntryPoint}`;
        importsField[`#workspace/${packageName}`] = importPath;

        // Also preserve any existing imports from the vendored package
        if (vendorPkgJson.imports && typeof vendorPkgJson.imports === 'object') {
          for (const [importKey, importValue] of Object.entries(vendorPkgJson.imports)) {
            // Only preserve non-#workspace/ imports
            if (!importKey.startsWith('#workspace/')) {
              importsField[`#workspace/${packageName}/${importKey.slice(1)}`] = importValue as string;
            }
          }
        }
      } catch (error) {
        throw new Error(
          `Failed to process imports for vendored package "${packageName}": ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    // Add the imports field if there are any mappings
    if (Object.keys(importsField).length > 0) {
      packageJson.imports = importsField;
    }

    // Ensure "vendor" is included in the "files" field
    if (vendoredPackageNames.length > 0 && Array.isArray(packageJson.files)) {
      if (!packageJson.files.includes('vendor')) {
        packageJson.files.push('vendor');
      }
    }

    // Write back
    await writeFile(packageJsonPath, JSON.stringify(packageJson, null, 2) + '\n', 'utf-8');
  } catch (error) {
    throw new Error(
      `Failed to rewrite package.json at ${packageJsonPath}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}
