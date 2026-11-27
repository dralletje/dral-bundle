import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Rewrite a path from .ts/.tsx to .js. A .d.ts is shipped as it is.
 */
function rewritePath(path: string): string {
  if (/\.d\.[mc]?tsx?$/.test(path)) return path;
  return path.replace(/\.tsx?$/, '.js');
}

/**
 * The declaration file the build writes for a source path (.ts/.tsx/.js/.jsx
 * to .d.ts, .mjs to .d.mts, .cjs to .d.cts). A .d.ts stays as it is.
 */
function rewritePathToDts(path: string): string {
  if (/\.d\.[mc]?ts$/.test(path)) return path;
  return path
    .replace(/\.mjs$/, '.d.mts')
    .replace(/\.cjs$/, '.d.cts')
    .replace(/\.(tsx?|jsx?)$/, '.d.ts');
}

/**
 * TypeScript and JavaScript sources get a generated .d.ts, so only they get
 * a "types" condition. A .json or .css export is left without one.
 */
function isTypeScriptSource(path: string): boolean {
  return /\.(tsx?|jsx?|mjs|cjs)$/.test(path) && !/\.d\.[mc]?ts$/.test(path);
}

/**
 * Deep walk an object and rewrite any string values ending in .ts/.tsx to .js
 * Also adds "types" conditions to subpath exports
 */
function deepRewriteExports(obj: any): any {
  if (typeof obj === 'string') {
    return rewritePath(obj);
  }
  
  if (Array.isArray(obj)) {
    return obj.map((item) => deepRewriteExports(item));
  }
  
  if (obj !== null && typeof obj === 'object') {
    const keys = Object.keys(obj);
    const isSubpathMap = keys.some(k => k.startsWith('.'));
    
    if (isSubpathMap) {
      // This is a subpath map like { ".": ..., "./utils": ... }
      // Recurse into each subpath, converting string values to condition objects
      const result: any = {};
      for (const [key, value] of Object.entries(obj)) {
        if (typeof value === 'string' && isTypeScriptSource(value)) {
          // Convert string subpath to object with types + default
          result[key] = {
            types: rewritePathToDts(value),
            default: rewritePath(value),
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
      const result: any = {};
      
      // Derive the types path from the first TypeScript source among the conditions
      if (!('types' in obj)) {
        const firstTypeScriptSource = Object.values(obj).find(
          (v): v is string => typeof v === 'string' && isTypeScriptSource(v),
        );
        if (firstTypeScriptSource) {
          result.types = rewritePathToDts(firstTypeScriptSource);
        }
      }
      
      for (const [key, value] of Object.entries(obj)) {
        if (key === 'types') {
          // Rewrite existing types to .d.ts
          result.types = typeof value === 'string' ? rewritePathToDts(value) : deepRewriteExports(value);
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
  const packageJson = JSON.parse(content);
  
  // Create a new package.json for the output
  const outputPackageJson: any = {};
  
  // Copy all fields except those we're transforming
  for (const [key, value] of Object.entries(packageJson)) {
    if (key === 'main') {
      outputPackageJson[key] = rewritePath(String(value));
    } else if (key === 'module') {
      outputPackageJson[key] = rewritePath(String(value));
    } else if (key === 'types') {
      // Rewrite types from .ts/.tsx to .d.ts
      const typesPath = String(value);
      if (typesPath.endsWith('.ts') || typesPath.endsWith('.tsx')) {
        outputPackageJson[key] = rewritePathToDts(typesPath);
      } else {
        outputPackageJson[key] = value;
      }
    } else if (key === 'bin') {
      // Rewrite all bin values
      if (typeof value === 'string') {
        outputPackageJson[key] = rewritePath(value);
      } else if (typeof value === 'object' && value !== null) {
        outputPackageJson[key] = {};
        for (const [binName, binPath] of Object.entries(value)) {
          outputPackageJson[key][binName] = rewritePath(String(binPath));
        }
      }
    } else if (key === 'exports') {
      if (typeof value === 'string' && !isTypeScriptSource(value)) {
        outputPackageJson[key] = value;
      } else if (typeof value === 'string') {
        // Convert string exports to object with types
        outputPackageJson[key] = {
          '.': {
            types: rewritePathToDts(value),
            default: rewritePath(value),
          },
        };
      } else {
        // Deep walk exports object
        outputPackageJson[key] = deepRewriteExports(value);
      }
    } else if (key === 'imports') {
      // Rewrite imports field paths (Node subpath imports like "#utils": "./src/utils.ts")
      if (typeof value === 'object' && value !== null) {
        const result: any = {};
        for (const [importKey, importValue] of Object.entries(value)) {
          if (typeof importValue === 'string') {
            result[importKey] = rewritePath(importValue);
          } else if (typeof importValue === 'object' && importValue !== null) {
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
  if (typeof packageJson.main === 'string' && !outputPackageJson.types && isTypeScriptSource(packageJson.main)) {
    outputPackageJson.types = rewritePathToDts(packageJson.main);
  }
  
  const outputPath = join(outDir, 'package.json');
  await writeFile(outputPath, JSON.stringify(outputPackageJson, null, 2) + '\n', 'utf-8');
}
