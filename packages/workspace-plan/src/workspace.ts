import { readFileSync, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { parse } from 'yaml';
import { glob } from 'glob';

export interface WorkspaceMember {
  dir: string;
  packageJson: any;
}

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
 * and globbing for package directories
 * @param workspaceRoot - The workspace root directory
 * @returns Map from package name to WorkspaceMember
 */
export async function discoverWorkspaceMembers(
  workspaceRoot: string
): Promise<Map<string, WorkspaceMember>> {
  const workspaceYamlPath = join(workspaceRoot, 'pnpm-workspace.yaml');

  // Read and parse pnpm-workspace.yaml
  let workspaceConfig: any;
  try {
    const yamlContent = readFileSync(workspaceYamlPath, 'utf-8');
    workspaceConfig = parse(yamlContent);
  } catch (error) {
    throw new Error(
      `Failed to read or parse pnpm-workspace.yaml at ${workspaceYamlPath}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  if (!workspaceConfig || !Array.isArray(workspaceConfig.packages)) {
    throw new Error(
      `Invalid pnpm-workspace.yaml format at ${workspaceYamlPath}. ` +
      `Expected 'packages' field with array of glob patterns.`
    );
  }

  const members = new Map<string, WorkspaceMember>();
  const patterns = workspaceConfig.packages as string[];

  // Process each glob pattern
  for (const pattern of patterns) {
    try {
      const matchedDirs = await glob(pattern, {
        cwd: workspaceRoot,
        absolute: false,
      });

      // Process each matched directory
      for (const relativeDir of matchedDirs) {
        const absoluteDir = join(workspaceRoot, relativeDir);
        const packageJsonPath = join(absoluteDir, 'package.json');

        // Try to read package.json
        try {
          const packageJsonContent = await readFile(packageJsonPath, 'utf-8');
          const packageJson = JSON.parse(packageJsonContent);

          // Skip if no name field
          if (!packageJson.name) {
            continue;
          }

          members.set(packageJson.name, {
            dir: absoluteDir,
            packageJson,
          });
        } catch (error) {
          // Skip directories without valid package.json
          continue;
        }
      }
    } catch (error) {
      throw new Error(
        `Failed to glob pattern "${pattern}" in workspace root ${workspaceRoot}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  return members;
}
