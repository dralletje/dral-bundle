import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { parse } from 'yaml';
import { glob } from 'glob';
import * as v from 'valibot';
import { readPackageJson } from 'package-json';
import type { PackageJson } from 'package-json';

export interface WorkspaceMember {
  dir: string;
  /** The package's name (a package without one is not a member). */
  name: string;
  packageJson: PackageJson;
}

/** What is read of pnpm-workspace.yaml: the package globs. */
const workspaceConfigSchema = v.looseObject({ packages: v.array(v.string()) });

/**
 * Walk up from startDir looking for pnpm-workspace.yaml
 * @param startDir - Directory to start searching from
 * @returns The directory containing pnpm-workspace.yaml, or null if not found
 */
export function findWorkspaceRoot(startDir: string): string | null {
  let currentDir = startDir;

  while (true) {
    const workspaceYamlPath = join(currentDir, 'pnpm-workspace.yaml');

    if (existsSync(workspaceYamlPath)) {
      return currentDir;
    }

    const parentDir = dirname(currentDir);

    // Check if we've reached the filesystem root
    if (parentDir === currentDir) {
      return null;
    }

    currentDir = parentDir;
  }
}

/**
 * Discover all workspace members by reading pnpm-workspace.yaml
 * and globbing for package directories. Patterns starting with `!` exclude
 * what they match, and nothing under node_modules is a member, as in pnpm.
 * @param workspaceRoot - The workspace root directory
 * @returns Map from package name to WorkspaceMember
 */
export async function discoverWorkspaceMembers(
  workspaceRoot: string
): Promise<Map<string, WorkspaceMember>> {
  const workspaceYamlPath = join(workspaceRoot, 'pnpm-workspace.yaml');

  let workspaceConfig: unknown;
  try {
    const yamlContent = readFileSync(workspaceYamlPath, 'utf-8');
    workspaceConfig = parse(yamlContent);
  } catch (error) {
    throw new Error(
      `Failed to read or parse pnpm-workspace.yaml at ${workspaceYamlPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error }
    );
  }

  const config = v.safeParse(workspaceConfigSchema, workspaceConfig);
  if (!config.success) {
    throw new Error(
      `Invalid pnpm-workspace.yaml format at ${workspaceYamlPath}. ` +
      `Expected 'packages' field with array of glob patterns.`
    );
  }

  const includes: string[] = [];
  const excludes: string[] = [];
  for (const pattern of config.output.packages) {
    if (pattern.startsWith('!')) {
      excludes.push(pattern.slice(1));
    } else {
      includes.push(pattern);
    }
  }
  // glob's ignore pattern `dir` drops only dir itself, `dir/**` drops dir and
  // everything under it: an excluded directory takes its subdirectories along.
  const ignore = [
    '**/node_modules/**',
    ...excludes.flatMap((pattern) => (pattern.endsWith('/**') ? [pattern] : [pattern, `${pattern}/**`])),
  ];

  const members = new Map<string, WorkspaceMember>();
  try {
    const matchedDirs = await glob(includes, {
      cwd: workspaceRoot,
      absolute: false,
      ignore,
    });

    for (const relativeDir of matchedDirs) {
      const absoluteDir = join(workspaceRoot, relativeDir);

      try {
        const packageJson = await readPackageJson(absoluteDir);

        // A package without a name is not a member
        if (!packageJson.name) {
          continue;
        }

        members.set(packageJson.name, {
          dir: absoluteDir,
          name: packageJson.name,
          packageJson,
        });
      } catch {
        // Skip directories without valid package.json
        continue;
      }
    }
  } catch (error) {
    throw new Error(
      `Failed to glob pattern "${includes.join('", "')}" in workspace root ${workspaceRoot}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error }
    );
  }

  return members;
}
