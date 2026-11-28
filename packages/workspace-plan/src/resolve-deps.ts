import semver from "semver";
import type { PackageJson } from "package-json";
import type { Workspace, WorkspaceMember } from "./workspace.ts";

export type DependencyField =
  | "dependencies"
  | "peerDependencies"
  | "optionalDependencies";

/** A package whose dependencies end up in the published package.json. */
export interface Lister {
  name: string;
  packageJson: PackageJson;
}

function notAMember(
  name: string,
  members: Map<string, WorkspaceMember>,
  where: string,
): Error {
  return new Error(
    `Workspace dependency "${name}" ${where} but not found in workspace members. ` +
      `Available members: ${[...members.keys()].join(", ")}`,
  );
}

/**
 * The private workspace packages `packageJson` reaches through `workspace:`
 * entries in `dependencies` (not devDependencies), transitively, each once.
 * A public workspace package is installed from the registry, so what it
 * depends on is not followed.
 */
export function vendoredPackages(
  packageJson: PackageJson,
  members: Map<string, WorkspaceMember>,
): WorkspaceMember[] {
  let visited = new Set<string>();
  let vendored: WorkspaceMember[] = [];

  const walk = (from: PackageJson) => {
    for (const [name, spec] of Object.entries(from.dependencies ?? {})) {
      if (!spec.startsWith("workspace:") || visited.has(name)) continue;
      visited.add(name);

      const member = members.get(name);
      if (!member)
        throw notAMember(name, members, "referenced in package.json");
      if (member.packageJson.private !== true) continue;

      vendored.push(member);
      walk(member.packageJson);
    }
  };
  walk(packageJson);

  return vendored;
}

/**
 * What a `workspace:` dependency on a public member becomes when published,
 * as pnpm publishes it: `workspace:*` the exact version, `workspace:^` and
 * `workspace:~` the version with that prefix, `workspace:<range>` the range.
 */
function publishedWorkspaceRange(
  spec: string,
  member: WorkspaceMember,
): string {
  const version = member.packageJson.version;
  if (!version)
    throw new Error(
      `Workspace dependency "${member.name}" has no version field`,
    );

  const range = spec.slice("workspace:".length);
  if (range === "*") return version;
  if (range === "^" || range === "~") return `${range}${version}`;
  if (semver.validRange(range) === null) {
    throw new Error(
      `Workspace dependency "${member.name}": "${spec}" is not supported. Use workspace:*, workspace:^, workspace:~ or workspace:<semver range>`,
    );
  }
  return range;
}

/** The range a `catalog:` dependency stands for, from pnpm-workspace.yaml. */
function catalogRange(
  name: string,
  spec: string,
  catalogs: Workspace["catalogs"],
  lister: Lister,
): string {
  const catalogName = spec.slice("catalog:".length) || "default";
  const range = catalogs.get(catalogName)?.get(name);
  if (range === undefined) {
    throw new Error(
      `"${lister.name}" depends on "${name}": "${spec}", but catalog "${catalogName}" has no "${name}"`,
    );
  }
  return range;
}

/**
 * The entries of one dependency field of `lister` as they are published:
 * `catalog:` resolved, `workspace:` on a public member as its published
 * range. A private member in `dependencies` is left out (it is vendored);
 * in peer or optional dependencies it throws, since it would have to be
 * installed next to the bundle.
 */
export function publishedDependencies(
  lister: Lister,
  field: DependencyField,
  workspace: Workspace,
): Map<string, string> {
  let published = new Map<string, string>();
  for (const [name, spec] of Object.entries(lister.packageJson[field] ?? {})) {
    if (spec.startsWith("catalog:")) {
      published.set(name, catalogRange(name, spec, workspace.catalogs, lister));
      continue;
    }
    if (!spec.startsWith("workspace:")) {
      published.set(name, spec);
      continue;
    }

    const member = workspace.members.get(name);
    if (!member)
      throw notAMember(
        name,
        workspace.members,
        `in ${field} of "${lister.name}"`,
      );
    if (member.packageJson.private === true) {
      if (field === "dependencies") continue;
      throw new Error(
        `"${lister.name}" has private workspace package "${name}" in ${field}: ` +
          `it would have to be installed next to the bundle, and a private package cannot be. Make "${name}" public, or move it to dependencies to bundle it`,
      );
    }
    published.set(name, publishedWorkspaceRange(spec, member));
  }
  return published;
}
