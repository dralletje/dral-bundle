import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { outputNameFor, declarationNameFor, isCodeFile } from './output-names.ts';

/** A JSON object (not an array, not null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Deep walk an object and rewrite any string values ending in .ts/.tsx to .js
 * Also adds "types" conditions to subpath exports
 */
function deepRewriteExports(obj: unknown): unknown {
  if (typeof obj === 'string') {
    return outputNameFor(obj);
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => deepRewriteExports(item));
  }

  if (isRecord(obj)) {
    const keys = Object.keys(obj);
    const isSubpathMap = keys.some(k => k.startsWith('.'));

    if (isSubpathMap) {
      // This is a subpath map like { ".": ..., "./utils": ... }
      // Recurse into each subpath, converting string values to condition objects
      const result: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(obj)) {
        // Only code files get a generated .d.ts: a .json or .css export gets no "types"
        if (typeof value === 'string' && isCodeFile(value)) {
          // Convert string subpath to object with types + default
          result[key] = {
            types: declarationNameFor(value),
            default: outputNameFor(value),
          };
        } else if (typeof value === 'string') {
          result[key] = value;
        } else {
          result[key] = deepRewriteExports(value);
        }
      }
      return result;
    } else {
      // This is a condition object like { "import": "./src/index.ts", "default": "./src/index.ts" }
      // Add types condition first, then rewrite all paths
      const result: Record<string, unknown> = {};

      // Derive the types path from the first TypeScript source among the conditions
      if (!('types' in obj)) {
        const firstTypeScriptSource = Object.values(obj).find(
          (v): v is string => typeof v === 'string' && isCodeFile(v),
        );
        if (firstTypeScriptSource) {
          result.types = declarationNameFor(firstTypeScriptSource);
        }
      }

      for (const [key, value] of Object.entries(obj)) {
        if (key === 'types') {
          // Rewrite existing types to .d.ts
          result.types = typeof value === 'string' ? declarationNameFor(value) : deepRewriteExports(value);
        } else {
          result[key] = deepRewriteExports(value);
        }
      }
      return result;
    }
  }

  return obj;
}



/**
 * Rewrite the package.json for the output directory
 */
export async function rewritePackageJson(packageDir: string, outDir: string): Promise<void> {
  const packageJsonPath = join(packageDir, 'package.json');
  const content = await readFile(packageJsonPath, 'utf-8');
  // The raw JSON, not a schema's output: unknown fields are copied in source order
  const packageJson: unknown = JSON.parse(content);
  if (!isRecord(packageJson)) {
    throw new Error(`${packageJsonPath}: not a JSON object`);
  }

  // Create a new package.json for the output
  const outputPackageJson: Record<string, unknown> = {};

  // Copy all fields except those we're transforming
  for (const [key, value] of Object.entries(packageJson)) {
    if (key === 'main') {
      outputPackageJson[key] = outputNameFor(String(value));
    } else if (key === 'module') {
      outputPackageJson[key] = outputNameFor(String(value));
    } else if (key === 'types') {
      // Rewrite types from .ts/.tsx to .d.ts
      const typesPath = String(value);
      if (typesPath.endsWith('.ts') || typesPath.endsWith('.tsx')) {
        outputPackageJson[key] = declarationNameFor(typesPath);
      } else {
        outputPackageJson[key] = value;
      }
    } else if (key === 'bin') {
      // Rewrite all bin values
      if (typeof value === 'string') {
        outputPackageJson[key] = outputNameFor(value);
      } else if (isRecord(value)) {
        const bin: Record<string, string> = {};
        for (const [binName, binPath] of Object.entries(value)) {
          bin[binName] = outputNameFor(String(binPath));
        }
        outputPackageJson[key] = bin;
      }
    } else if (key === 'exports') {
      if (typeof value === 'string' && !isCodeFile(value)) {
        outputPackageJson[key] = value;
      } else if (typeof value === 'string') {
        // Convert string exports to object with types
        outputPackageJson[key] = {
          '.': {
            types: declarationNameFor(value),
            default: outputNameFor(value),
          },
        };
      } else {
        // Deep walk exports object
        outputPackageJson[key] = deepRewriteExports(value);
      }
    } else if (key === 'imports') {
      // Rewrite imports field paths (Node subpath imports like "#utils": "./src/utils.ts")
      if (isRecord(value)) {
        const result: Record<string, unknown> = {};
        for (const [importKey, importValue] of Object.entries(value)) {
          if (typeof importValue === 'string') {
            result[importKey] = outputNameFor(importValue);
          } else if (isRecord(importValue)) {
            // Handle conditional imports like { "node": "./src/utils.ts", "default": "./src/utils.ts" }
            result[importKey] = deepRewriteExports(importValue);
          } else {
            result[importKey] = importValue;
          }
        }
        outputPackageJson[key] = result;
      } else {
        outputPackageJson[key] = value;
      }
     } else if (key === 'devDependencies') {
      // Skip devDependencies
      continue;
    } else if (key === 'scripts') {
      // Skip scripts
      continue;
    } else if (key === 'files') {
      // The output already holds exactly what ships; "files" would make
      // npm pack leave out the compiled code it does not list
      continue;
    } else {
      // Keep everything else as-is
      outputPackageJson[key] = value;
    }
  }

  // If there's a main field but no types field, point types at main's declarations
  const main = packageJson.main;
  if (typeof main === 'string' && !outputPackageJson.types && isCodeFile(main)) {
    outputPackageJson.types = declarationNameFor(main);
  }

  const outputPath = join(outDir, 'package.json');
  await writeFile(outputPath, JSON.stringify(outputPackageJson, null, 2) + '\n', 'utf-8');
}
