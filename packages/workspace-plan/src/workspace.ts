import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { parse } from "yaml";
import { glob } from "glob";
import * as v from "valibot";
import { readPackageJson } from "package-json";
import type { PackageJson } from "package-json";

export interface WorkspaceMember {
  dir: string;
  /** The package's name (a package without one is not a member). */
  name: string;
  packageJson: PackageJson;
}

export interface Workspace {
  members: Map<string, WorkspaceMember>;
  /** Catalogs by name; the default catalog (`catalog:` or `catalogs.default`) is "default". */
  catalogs: Map<string, Map<string, string>>;
}

const packagesSchema = v.looseObject({ packages: v.array(v.string()) });

const catalogSchema = v.record(v.string(), v.string());
const catalogsSchema = v.looseObject({
  catalog: v.optional(catalogSchema),
  catalogs: v.optional(v.record(v.string(), catalogSchema)),
});

/** The closest folder at or above `startDir` with a pnpm-workspace.yaml, or null. */
export function findWorkspaceRoot(startDir: string): string | null {
  let currentDir = startDir;
  while (!existsSync(join(currentDir, "pnpm-workspace.yaml"))) {
    const parentDir = dirname(currentDir);
    if (parentDir === currentDir) return null;
    currentDir = parentDir;
  }
  return currentDir;
}

/**
 * The members and catalogs of the workspace at `workspaceRoot`, from its
 * pnpm-workspace.yaml. Patterns starting with `!` exclude what they match,
 * and nothing under node_modules is a member, as in pnpm. A matched folder
 * without a package.json is not a member; an invalid package.json, or two
 * members with the same name, throw.
 */
export async function readWorkspace(workspaceRoot: string): Promise<Workspace> {
  const workspaceYamlPath = join(workspaceRoot, "pnpm-workspace.yaml");

  let workspaceConfig: unknown;
  try {
    workspaceConfig = parse(readFileSync(workspaceYamlPath, "utf-8"));
  } catch (error) {
    throw new Error(
      `Failed to read or parse pnpm-workspace.yaml at ${workspaceYamlPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  }

  const packages = v.safeParse(packagesSchema, workspaceConfig);
  if (!packages.success) {
    throw new Error(
      `Invalid pnpm-workspace.yaml format at ${workspaceYamlPath}. ` +
        `Expected 'packages' field with array of glob patterns.`,
    );
  }
  const catalogConfig = v.safeParse(catalogsSchema, workspaceConfig);
  if (!catalogConfig.success) {
    throw new Error(
      `Invalid catalogs in pnpm-workspace.yaml at ${workspaceYamlPath}: ${v.summarize(catalogConfig.issues)}`,
    );
  }

  let catalogs = new Map<string, Map<string, string>>();
  for (const [name, catalog] of Object.entries(
    catalogConfig.output.catalogs ?? {},
  )) {
    catalogs.set(name, new Map(Object.entries(catalog)));
  }
  if (catalogConfig.output.catalog !== undefined) {
    if (catalogs.has("default")) {
      throw new Error(
        `${workspaceYamlPath} has both "catalog" and "catalogs.default": use one`,
      );
    }
    catalogs.set(
      "default",
      new Map(Object.entries(catalogConfig.output.catalog)),
    );
  }

  let includes: string[] = [];
  let excludes: string[] = [];
  for (const pattern of packages.output.packages) {
    if (pattern.startsWith("!")) {
      excludes.push(pattern.slice(1));
    } else {
      includes.push(pattern);
    }
  }
  // glob's ignore pattern `dir` drops only dir itself; `dir/**` also drops what is under it
  const ignore = [
    "**/node_modules/**",
    ...excludes.flatMap((pattern) =>
      pattern.endsWith("/**") ? [pattern] : [pattern, `${pattern}/**`],
    ),
  ];

  let members = new Map<string, WorkspaceMember>();
  for (const relativeDir of await glob(includes, {
    cwd: workspaceRoot,
    ignore,
  })) {
    const dir = join(workspaceRoot, relativeDir);
    if (!existsSync(join(dir, "package.json"))) continue;

    const packageJson = await readPackageJson(dir);
    if (!packageJson.name) continue;

    const earlier = members.get(packageJson.name);
    if (earlier !== undefined) {
      throw new Error(
        `Two workspace members are named "${packageJson.name}": ${earlier.dir} and ${dir}`,
      );
    }
    members.set(packageJson.name, { dir, name: packageJson.name, packageJson });
  }

  return { members, catalogs };
}
