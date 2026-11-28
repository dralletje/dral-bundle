import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** A JSON object (not an array, not null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The `--import` loaders a package declares in `node.config.json` at its
 * root (Node's config file, `nodeOptions.import`): the place for loaders
 * where no command line exists to put a flag on, as in a library or a
 * component that others import.
 *
 * Node reads this file only with `--experimental-default-config-file` or
 * `--config-file`; dral-build reads it regardless, since the package's own
 * code is what the build compiles.
 *
 * Not supported yet, so they fail the build: the versioned form
 * (`{ "configs": [{ "nodeVersion", "config" }] }`), and `require` or
 * `experimental-loader` preloads.
 */
export async function nodeConfigImports(packageDir: string): Promise<string[]> {
  let content: string;
  try {
    content = await readFile(join(packageDir, 'node.config.json'), 'utf-8');
  } catch {
    return [];
  }

  let config: unknown;
  try {
    config = JSON.parse(content);
  } catch (error) {
    throw new Error(`node.config.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }

  if (!isRecord(config)) {
    throw new Error('node.config.json must hold an object');
  }
  if ('configs' in config) {
    throw new Error('node.config.json: the versioned "configs" form is not supported yet; put "nodeOptions" at the top level');
  }

  const nodeOptions = config.nodeOptions ?? {};
  if (!isRecord(nodeOptions)) {
    throw new Error('node.config.json: "nodeOptions" must be an object');
  }
  for (const option of ['require', 'experimental-loader']) {
    if (option in nodeOptions) {
      throw new Error(`node.config.json: "nodeOptions.${option}" is not supported yet (only "import")`);
    }
  }

  const value = nodeOptions.import;
  if (value == null) return [];
  const imports: unknown[] = Array.isArray(value) ? value : [value];
  if (!imports.every((entry): entry is string => typeof entry === 'string')) {
    throw new Error('node.config.json: "nodeOptions.import" must be a string or an array of strings');
  }
  return imports;
}
