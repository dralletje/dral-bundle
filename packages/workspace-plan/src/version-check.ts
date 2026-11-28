import semver from 'semver';
import type { PackageJson } from 'package-json';
import type { WorkspaceMember } from './workspace.ts';

export type DependencyField = 'dependencies' | 'peerDependencies' | 'optionalDependencies';

/**
 * Collect all external (non-workspace) dependencies in one field of a package.json
 * A dependency is external if its version specifier does NOT start with 'workspace:'
 *
 * @param pkgJson - The package.json object
 * @returns Record mapping dependency names to their version specifiers
 */
function getExternalDeps(pkgJson: PackageJson, field: DependencyField): Record<string, string> {
  const externalDeps: Record<string, string> = {};
  const dependencies = pkgJson[field] ?? {};

  for (const [depName, depVersion] of Object.entries(dependencies)) {
    if (!depVersion.startsWith('workspace:')) {
      externalDeps[depName] = depVersion;
    }
  }

  return externalDeps;
}

/**
 * Check if two semver ranges are compatible (have a non-empty intersection)
 *
 * @param range1 - First semver range
 * @param range2 - Second semver range
 * @returns true if ranges are compatible, false otherwise
 */
function areRangesCompatible(range1: string, range2: string): boolean {
  try {
    return semver.intersects(range1, range2);
  } catch {
    // If semver parsing fails, consider them incompatible
    return false;
  }
}

/**
 * Get the stricter (narrower) of two compatible semver ranges
 *
 * @param range1 - First semver range
 * @param range2 - Second semver range
 * @returns The stricter range, or range1 if neither is a strict subset
 */
function getStricterRange(range1: string, range2: string): string {
  try {
    // Check if range1 is a subset of range2 (range1 is stricter)
    if (semver.subset(range1, range2)) {
      return range1;
    }
    // Check if range2 is a subset of range1 (range2 is stricter)
    if (semver.subset(range2, range1)) {
      return range2;
    }
    // Neither is a strict subset, return range1
    return range1;
  } catch {
    // If comparison fails, return range1
    return range1;
  }
}

/**
 * Check for version conflicts in external dependencies across the target package
 * and all workspace dependencies.
 *
 * Collects all external dependencies from the target package and workspace deps.
 * For each external dependency that appears in multiple packages, checks if the
 * semver ranges are compatible. If incompatible, throws an error listing which
 * packages want which versions.
 *
 * @param targetPkgJson - The package.json object of the target package
 * @param workspaceDeps - Array of workspace dependencies
 * @throws Error if version conflicts are detected
 */
export function checkVersionConflicts(
  targetPkgJson: PackageJson,
  workspaceDeps: WorkspaceMember[],
  field: DependencyField,
): void {
  // Collect all external dependencies with their sources
  const depSources: Record<string, Array<{ pkgName: string; version: string }>> = {};

  // Add target package's external dependencies
  const targetExternalDeps = getExternalDeps(targetPkgJson, field);
  const targetPkgName = targetPkgJson.name || 'target-package';

  for (const [depName, depVersion] of Object.entries(targetExternalDeps)) {
    if (!depSources[depName]) {
      depSources[depName] = [];
    }
    depSources[depName].push({
      pkgName: targetPkgName,
      version: depVersion,
    });
  }

  // Add workspace dependencies' external dependencies
  for (const member of workspaceDeps) {
    const externalDeps = getExternalDeps(member.packageJson, field);
    const memberName = member.name;

    for (const [depName, depVersion] of Object.entries(externalDeps)) {
      if (!depSources[depName]) {
        depSources[depName] = [];
      }
      depSources[depName].push({
        pkgName: memberName,
        version: depVersion,
      });
    }
  }

  // Check for conflicts: for each dependency that appears multiple times,
  // verify that all ranges are compatible
  const conflicts: Array<{
    depName: string;
    sources: Array<{ pkgName: string; version: string }>;
  }> = [];

  for (const [depName, sources] of Object.entries(depSources)) {
    if (sources.length <= 1) {
      // No conflict if only one package depends on it
      continue;
    }

    // Check compatibility between all pairs
    let isCompatible = true;
    for (const [i, a] of sources.entries()) {
      for (const b of sources.slice(i + 1)) {
        if (!areRangesCompatible(a.version, b.version)) {
          isCompatible = false;
          break;
        }
      }
      if (!isCompatible) {
        break;
      }
    }

    if (!isCompatible) {
      conflicts.push({ depName, sources });
    }
  }

  // If there are conflicts, throw an error with details
  if (conflicts.length > 0) {
    let errorMessage = `Version conflicts detected in external ${field}:\n\n`;

    for (const { depName, sources } of conflicts) {
      errorMessage += `  ${depName}:\n`;
      for (const { pkgName, version } of sources) {
        errorMessage += `    - ${pkgName}: ${version}\n`;
      }
      errorMessage += '\n';
    }

    throw new Error(errorMessage.trim());
  }
}

/**
 * Merge all external dependencies from the target package and workspace dependencies
 * into a single record.
 *
 * When the same dependency appears multiple times with compatible ranges,
 * uses the stricter/narrower range.
 *
 * @param targetPkgJson - The package.json object of the target package
 * @param workspaceDeps - Array of workspace dependencies
 * @returns Record mapping dependency names to their merged version specifiers
 */
export function mergeExternalDeps(
  targetPkgJson: PackageJson,
  workspaceDeps: WorkspaceMember[],
  field: DependencyField,
): Record<string, string> {
  // Collect all external dependencies with their sources
  const depVersions: Record<string, string[]> = {};

  // Add target package's external dependencies
  const targetExternalDeps = getExternalDeps(targetPkgJson, field);

  for (const [depName, depVersion] of Object.entries(targetExternalDeps)) {
    if (!depVersions[depName]) {
      depVersions[depName] = [];
    }
    depVersions[depName].push(depVersion);
  }

  // Add workspace dependencies' external dependencies
  for (const member of workspaceDeps) {
    const externalDeps = getExternalDeps(member.packageJson, field);

    for (const [depName, depVersion] of Object.entries(externalDeps)) {
      if (!depVersions[depName]) {
        depVersions[depName] = [];
      }
      depVersions[depName].push(depVersion);
    }
  }

  // Merge versions: for each dependency, find the stricter range
  const merged: Record<string, string> = {};

  for (const [depName, versions] of Object.entries(depVersions)) {
    if (versions.length === 0) {
      continue;
    }

    // Fold all versions into the strictest compatible range
    merged[depName] = versions.reduce((result, version) =>
      getStricterRange(result, version),
    );
  }

  return merged;
}
