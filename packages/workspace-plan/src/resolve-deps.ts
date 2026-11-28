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
 * @param targetPkgJson - The package.json object of the target package
 * @param members - Map from package name to WorkspaceMember
 * @returns Array of WorkspaceMember objects representing the full transitive
 *          closure of workspace dependencies (not including the target itself).
 *          Each member appears only once (deduplicated).
 * @throws Error if a workspace dependency is referenced but not found in members
 */
export function resolveWorkspaceDeps(
  targetPkgJson: PackageJson,
  members: Map<string, WorkspaceMember>
): WorkspaceMember[] {
  const visited = new Set<string>();
  const result: WorkspaceMember[] = [];

  /**
   * Recursively walk dependencies and collect workspace members
   */
  function walkDeps(pkgJson: PackageJson, depth: number = 0): void {
    // Get dependencies (not devDependencies)
    const dependencies = pkgJson.dependencies ?? {};

    for (const [depName, depVersion] of Object.entries(dependencies)) {
      // Check if this is a workspace dependency
      if (depVersion.startsWith('workspace:')) {
        // Skip if already visited (deduplication)
        if (visited.has(depName)) {
          continue;
        }

        // Mark as visited
        visited.add(depName);

        // Look up the member in the members map
        const member = members.get(depName);
        if (!member) {
          throw new Error(
            `Workspace dependency "${depName}" referenced in package.json ` +
            `but not found in workspace members. ` +
            `Available members: ${Array.from(members.keys()).join(', ')}`
          );
        }

        // Add to result
        result.push(member);

        // Recursively walk this member's dependencies
        walkDeps(member.packageJson, depth + 1);
      }
    }
  }

  // Start the walk from the target package
  walkDeps(targetPkgJson);

  return result;
}
