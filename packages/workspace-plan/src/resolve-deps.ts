import type { PackageJson } from 'package-json';
import type { WorkspaceMember } from './workspace.ts';

/**
 * Resolve transitive workspace dependencies for a target package.
 *
 * Starting from the target package's package.json, walks its `dependencies`
 * (NOT devDependencies) to find entries with the `workspace:` protocol
 * (e.g., `"some-pkg": "workspace:*"`). For each such dependency, looks it up
 * in the `members` map, then recursively walks that member's dependencies too.
 *
 * @returns The full transitive closure of workspace dependencies (not
 *          including the target itself), each member once.
 * @throws Error if a workspace dependency is referenced but not found in members
 */
export function resolveWorkspaceDeps(
  targetPkgJson: PackageJson,
  members: Map<string, WorkspaceMember>
): WorkspaceMember[] {
  const visited = new Set<string>();
  const result: WorkspaceMember[] = [];

  function walkDeps(pkgJson: PackageJson): void {
    for (const [depName, depVersion] of Object.entries(pkgJson.dependencies ?? {})) {
      if (!depVersion.startsWith('workspace:') || visited.has(depName)) {
        continue;
      }
      visited.add(depName);

      const member = members.get(depName);
      if (!member) {
        throw new Error(
          `Workspace dependency "${depName}" referenced in package.json ` +
          `but not found in workspace members. ` +
          `Available members: ${[...members.keys()].join(', ')}`
        );
      }

      result.push(member);
      walkDeps(member.packageJson);
    }
  }

  walkDeps(targetPkgJson);

  return result;
}
