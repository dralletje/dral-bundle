import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findWorkspaceRoot, discoverWorkspaceMembers } from './workspace.ts';
import type { WorkspaceMember } from './workspace.ts';
import { resolveWorkspaceDeps } from './resolve-deps.ts';
import { checkVersionConflicts, mergeExternalDeps } from './version-check.ts';

export type { WorkspaceMember } from './workspace.ts';

/**
 * What publishing a package out of a pnpm workspace takes:
 * - standalone: no `workspace:` in its dependencies, peerDependencies or
 *   optionalDependencies; nothing to plan.
 * - workspace: the private workspace packages it reaches (through
 *   `dependencies`, transitively), which go inside the published package,
 *   and the fields the published package.json gets instead of its own:
 *   - dependencies: every external dependency of the package and of the
 *     workspace packages it reaches, merged to the stricter range, plus
 *     public workspace packages as `^<version>`
 *   - peerDependencies, optionalDependencies: those of the package and its
 *     vendored packages, merged the same way; a workspace one must be public
 *     and becomes `^<version>`
 *   - peerDependenciesMeta: `optional` for a peer every lister marks optional
 */
export type WorkspacePlan =
  | { kind: 'standalone' }
  | {
      kind: 'workspace';
      workspaceRoot: string;
      vendored: WorkspaceMember[];
      dependencies: Record<string, string>;
      peerDependencies: Record<string, string>;
      peerDependenciesMeta: Record<string, { optional: true }>;
      optionalDependencies: Record<string, string>;
    };

/**
 * Plan the package in `packageDir`. Reads package.json files and
 * pnpm-workspace.yaml; writes nothing.
 *
 * Throws when the package has `workspace:` dependencies but no workspace,
 * is not a member of its workspace, depends on a workspace package that is
 * not there, reaches external dependencies with ranges that do not overlap,
 * depends on a public workspace package without a version, or has a private
 * workspace package as a peer or optional dependency.
 */
export async function planWorkspace(packageDir: string): Promise<WorkspacePlan> {
  const packageJson = JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf-8'));

  const hasWorkspaceDeps = [
    ...Object.values(packageJson.dependencies ?? {}),
    ...Object.values(packageJson.peerDependencies ?? {}),
    ...Object.values(packageJson.optionalDependencies ?? {}),
  ].some((version) => typeof version === 'string' && version.startsWith('workspace:'));
  if (!hasWorkspaceDeps) {
    return { kind: 'standalone' };
  }

  const workspaceRoot = findWorkspaceRoot(packageDir);
  if (!workspaceRoot) {
    throw new Error(
      `Package has workspace: dependencies but no pnpm-workspace.yaml was found ` +
      `in any parent directory of ${packageDir}.`
    );
  }

  const members = await discoverWorkspaceMembers(workspaceRoot);
  if (!members.has(packageJson.name)) {
    throw new Error(
      `Package "${packageJson.name}" has workspace: dependencies but is not listed as a member of the workspace at ${workspaceRoot}. Add it to pnpm-workspace.yaml.`
    );
  }

  const workspaceDeps = resolveWorkspaceDeps(packageJson, members);
  checkVersionConflicts(packageJson, workspaceDeps, 'dependencies');

  const plannedDependencies = mergeExternalDeps(packageJson, workspaceDeps, 'dependencies');
  const vendored: WorkspaceMember[] = [];
  for (const dep of workspaceDeps) {
    if (dep.packageJson.private === true) {
      vendored.push(dep);
      continue;
    }
    const version = dep.packageJson.version;
    if (!version) {
      throw new Error(`Workspace dependency "${dep.packageJson.name}" has no version field`);
    }
    plannedDependencies[dep.packageJson.name] = `^${version}`;
  }

  // Peer and optional dependencies of what ends up in the bundle: the
  // package and its vendored packages. A workspace one must be public (it is
  // installed next to the bundle, not inside it) and becomes ^<version>.
  const inBundle = [{ dir: packageDir, packageJson }, ...vendored];
  const planned: Record<'peerDependencies' | 'optionalDependencies', Record<string, string>> = {
    peerDependencies: {},
    optionalDependencies: {},
  };
  for (const field of ['peerDependencies', 'optionalDependencies'] as const) {
    checkVersionConflicts(packageJson, vendored, field);
    planned[field] = mergeExternalDeps(packageJson, vendored, field);

    for (const listedBy of inBundle) {
      for (const [name, version] of Object.entries(listedBy.packageJson[field] ?? {})) {
        if (typeof version !== 'string' || !version.startsWith('workspace:')) continue;
        const member = members.get(name);
        if (!member) {
          throw new Error(
            `Workspace dependency "${name}" in ${field} of "${listedBy.packageJson.name}" not found in workspace members. ` +
            `Available members: ${Array.from(members.keys()).join(', ')}`
          );
        }
        if (member.packageJson.private === true) {
          throw new Error(
            `"${listedBy.packageJson.name}" has private workspace package "${name}" in ${field}: ` +
            `it would have to be installed next to the bundle, and a private package cannot be. Make "${name}" public, or move it to dependencies to bundle it`
          );
        }
        if (!member.packageJson.version) {
          throw new Error(`Workspace dependency "${name}" has no version field`);
        }
        planned[field][name] = `^${member.packageJson.version}`;
      }
    }
  }

  // A peer is optional in the bundle only when everything that lists it says so
  const peerDependenciesMeta: Record<string, { optional: true }> = {};
  for (const name of Object.keys(planned.peerDependencies)) {
    const listers = inBundle.filter((member) => Object.hasOwn(member.packageJson.peerDependencies ?? {}, name));
    const allOptional = listers.every((member) => member.packageJson.peerDependenciesMeta?.[name]?.optional === true);
    if (allOptional) {
      peerDependenciesMeta[name] = { optional: true };
    }
  }

  return {
    kind: 'workspace',
    workspaceRoot,
    vendored,
    dependencies: plannedDependencies,
    peerDependencies: planned.peerDependencies,
    peerDependenciesMeta,
    optionalDependencies: planned.optionalDependencies,
  };
}
