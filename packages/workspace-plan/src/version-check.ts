import semver from 'semver';
import type { PackageJson } from 'package-json';
import type { WorkspaceMember } from './workspace.ts';

export type DependencyField = 'dependencies' | 'peerDependencies' | 'optionalDependencies';

/** The dependencies in one field of a package.json that are not `workspace:` ones. */
function getExternalDeps(pkgJson: PackageJson, field: DependencyField): Record<string, string> {
  const externalDeps: Record<string, string> = {};
  for (const [depName, depVersion] of Object.entries(pkgJson[field] ?? {})) {
    if (!depVersion.startsWith('workspace:')) {
      externalDeps[depName] = depVersion;
    }
  }
  return externalDeps;
}

/** Whether two semver ranges overlap; a range semver cannot parse overlaps nothing. */
function areRangesCompatible(range1: string, range2: string): boolean {
  try {
    return semver.intersects(range1, range2);
  } catch {
    return false;
  }
}

/**
 * The narrower of two compatible semver ranges: the one that is a subset of
 * the other, else (neither is, or semver cannot compare them) range1.
 */
function getStricterRange(range1: string, range2: string): string {
  try {
    if (semver.subset(range1, range2)) {
      return range1;
    }
    if (semver.subset(range2, range1)) {
      return range2;
    }
    return range1;
  } catch {
    return range1;
  }
}

/**
 * Throw when an external dependency in `field` is listed by the target
 * package and/or workspace dependencies with ranges that do not all overlap,
 * listing which package wants which range.
 */
export function checkVersionConflicts(
  targetPkgJson: PackageJson,
  workspaceDeps: WorkspaceMember[],
  field: DependencyField,
): void {
  const depSources: Record<string, Array<{ pkgName: string; version: string }>> = {};

  const targetPkgName = targetPkgJson.name || 'target-package';
  for (const [depName, depVersion] of Object.entries(getExternalDeps(targetPkgJson, field))) {
    (depSources[depName] ??= []).push({ pkgName: targetPkgName, version: depVersion });
  }

  for (const member of workspaceDeps) {
    for (const [depName, depVersion] of Object.entries(getExternalDeps(member.packageJson, field))) {
      (depSources[depName] ??= []).push({ pkgName: member.name, version: depVersion });
    }
  }

  // Every pair of ranges must overlap (a lone range trivially does)
  const conflicts = Object.entries(depSources).filter(([, sources]) =>
    sources.some((a, i) => sources.slice(i + 1).some((b) => !areRangesCompatible(a.version, b.version))),
  );

  if (conflicts.length > 0) {
    let errorMessage = `Version conflicts detected in external ${field}:\n\n`;

    for (const [depName, sources] of conflicts) {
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
 * Merge the external dependencies in `field` of the target package and
 * workspace dependencies into one record, folding each one's ranges into the
 * stricter one.
 */
export function mergeExternalDeps(
  targetPkgJson: PackageJson,
  workspaceDeps: WorkspaceMember[],
  field: DependencyField,
): Record<string, string> {
  const depVersions: Record<string, string[]> = {};

  for (const pkgJson of [targetPkgJson, ...workspaceDeps.map((member) => member.packageJson)]) {
    for (const [depName, depVersion] of Object.entries(getExternalDeps(pkgJson, field))) {
      (depVersions[depName] ??= []).push(depVersion);
    }
  }

  const merged: Record<string, string> = {};
  for (const [depName, versions] of Object.entries(depVersions)) {
    merged[depName] = versions.reduce((result, version) => getStricterRange(result, version));
  }

  return merged;
}
