import { readPackageJson } from "package-json";
import { findWorkspaceRoot, readWorkspace } from "./workspace.ts";
import type { WorkspaceMember } from "./workspace.ts";
import { publishedDependencies, vendoredPackages } from "./resolve-deps.ts";
import type { Lister } from "./resolve-deps.ts";
import { mergeRanges } from "./version-check.ts";

export type { WorkspaceMember } from "./workspace.ts";

/**
 * What publishing a package out of a pnpm workspace takes:
 * - standalone: no `workspace:` or `catalog:` in its dependencies,
 *   peerDependencies or optionalDependencies; nothing to plan.
 * - workspace: the private workspace packages it reaches (through
 *   `dependencies`, transitively), which go inside the published package,
 *   and the fields the published package.json gets instead of its own:
 *   - dependencies: those of the package and its vendored packages, merged
 *     to the narrowest range, with public workspace packages as pnpm
 *     publishes them (`workspace:*` the exact version, `workspace:^` as
 *     `^<version>`) and `catalog:` resolved
 *   - peerDependencies, optionalDependencies: the same; a workspace one
 *     must be public
 *   - peerDependenciesMeta: `optional` for a peer every lister marks optional
 */
export type WorkspacePlan =
  | { kind: "standalone" }
  | {
      kind: "workspace";
      workspaceRoot: string;
      vendored: WorkspaceMember[];
      dependencies: Map<string, string>;
      peerDependencies: Map<string, string>;
      peerDependenciesMeta: Map<string, { optional: true }>;
      optionalDependencies: Map<string, string>;
    };

/**
 * Plan the package in `packageDir`. Reads package.json files and
 * pnpm-workspace.yaml; writes nothing.
 *
 * Throws when the package needs a workspace but has none, is not a member of
 * its workspace, depends on a workspace package that is not there, lists a
 * dependency with ranges no one range satisfies, depends on a public
 * workspace package without a version, has a private workspace package as a
 * peer or optional dependency, or uses a catalog entry that does not exist.
 */
export async function planWorkspace(
  packageDir: string,
): Promise<WorkspacePlan> {
  const packageJson = await readPackageJson(packageDir);

  const needsWorkspace = [
    ...Object.values(packageJson.dependencies ?? {}),
    ...Object.values(packageJson.peerDependencies ?? {}),
    ...Object.values(packageJson.optionalDependencies ?? {}),
  ].some(
    (spec) => spec.startsWith("workspace:") || spec.startsWith("catalog:"),
  );
  if (!needsWorkspace) {
    return { kind: "standalone" };
  }

  const workspaceRoot = findWorkspaceRoot(packageDir);
  if (!workspaceRoot) {
    throw new Error(
      `Package has workspace: or catalog: dependencies but no pnpm-workspace.yaml was found ` +
        `in any parent directory of ${packageDir}.`,
    );
  }

  const workspace = await readWorkspace(workspaceRoot);
  if (
    packageJson.name === undefined ||
    !workspace.members.has(packageJson.name)
  ) {
    throw new Error(
      `Package "${packageJson.name}" has workspace: or catalog: dependencies but is not listed as a member of the workspace at ${workspaceRoot}. Add it to pnpm-workspace.yaml.`,
    );
  }

  const vendored = vendoredPackages(packageJson, workspace.members);
  const inBundle: Lister[] = [
    { name: packageJson.name, packageJson },
    ...vendored,
  ];
  const plannedField = (
    field: "dependencies" | "peerDependencies" | "optionalDependencies",
  ) =>
    mergeRanges(
      inBundle.map((lister) => ({
        name: lister.name,
        ranges: publishedDependencies(lister, field, workspace),
      })),
      field,
    );

  const peerDependencies = plannedField("peerDependencies");
  let peerDependenciesMeta = new Map<string, { optional: true }>();
  for (const name of peerDependencies.keys()) {
    const listers = inBundle.filter((lister) =>
      Object.hasOwn(lister.packageJson.peerDependencies ?? {}, name),
    );
    if (
      listers.every(
        (lister) =>
          lister.packageJson.peerDependenciesMeta?.[name]?.optional === true,
      )
    ) {
      peerDependenciesMeta.set(name, { optional: true });
    }
  }

  return {
    kind: "workspace",
    workspaceRoot,
    vendored,
    dependencies: plannedField("dependencies"),
    peerDependencies,
    peerDependenciesMeta,
    optionalDependencies: plannedField("optionalDependencies"),
  };
}
