import { readFile, stat } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { glob } from 'glob';

export interface ValidationError {
  file: string;
  importPath: string;
  resolvedPath: string;
}

/**
 * Validate that all relative imports in .js files resolve to actual files in the output directory.
 * Returns an array of validation errors (empty if everything is valid).
 */
export async function validateOutput(outDir: string): Promise<ValidationError[]> {
  const errors: ValidationError[] = [];
  
  const jsFiles = await glob('**/*.js', { cwd: outDir, nodir: true });
  
  for (const jsFile of jsFiles) {
    const fullPath = join(outDir, jsFile);
    const content = await readFile(fullPath, 'utf-8');
    const dir = dirname(fullPath);
    
    // Find all relative import paths in the file
    // Match: from "./path" or from './path' (static imports/re-exports)
    const fromImports = [...content.matchAll(/from\s+['"](\.[^'"]+)['"]/g)];
    // Match: import("./path") or import('./path') (dynamic imports)
    const dynamicImports = [...content.matchAll(/import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g)];
    // Match: import "./path" or import './path' (side-effect imports)
    const sideEffectImports = [...content.matchAll(/import\s+['"](\.[^'"]+)['"]/g)];
    
    const allImports = [
      // Every pattern has exactly one capture group, so m[1] is always set
      ...fromImports.map(m => m[1]!),
      ...dynamicImports.map(m => m[1]!),
      ...sideEffectImports.map(m => m[1]!),
    ];
    
    for (const importPath of allImports) {
      const resolvedPath = resolve(dir, importPath);
      
      try {
        await stat(resolvedPath);
      } catch {
        errors.push({
          file: jsFile,
          importPath,
          resolvedPath,
        });
      }
    }
  }
  
  return errors;
}
