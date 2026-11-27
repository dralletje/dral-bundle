/**
 * Rewrite import/export paths from .ts/.tsx to .js
 */
export function rewriteImportPaths(code: string): string {
  // Match patterns like:
  // - from 'path.ts' or from "path.ts"
  // - import('path.ts') or import("path.ts")
  // - require('path.ts') or require("path.ts")
  // And rewrite .ts/.tsx to .js
  
  return code
    // Handle from/import statements: from 'path.ts' or from "path.ts"
    .replace(/from\s+(['"])([^'"]+\.tsx?)(['"])/g, (match, quote1, path, quote2) => {
      const newPath = path.replace(/\.tsx?$/, '.js');
      return `from ${quote1}${newPath}${quote2}`;
    })
    // Handle side-effect imports: import 'path.ts' or import "path.ts"
    .replace(/import\s+(['"])([^'"]+\.tsx?)(['"])/g, (match, quote1, path, quote2) => {
      const newPath = path.replace(/\.tsx?$/, '.js');
      return `import ${quote1}${newPath}${quote2}`;
    })
    // Handle dynamic imports: import('path.ts') or import("path.ts")
    .replace(/import\s*\(\s*(['"])([^'"]+\.tsx?)(['"])\s*\)/g, (match, quote1, path, quote2) => {
      const newPath = path.replace(/\.tsx?$/, '.js');
      return `import(${quote1}${newPath}${quote2})`;
    })
    // Handle require: require('path.ts') or require("path.ts")
    .replace(/require\s*\(\s*(['"])([^'"]+\.tsx?)(['"])\s*\)/g, (match, quote1, path, quote2) => {
      const newPath = path.replace(/\.tsx?$/, '.js');
      return `require(${quote1}${newPath}${quote2})`;
    });
}
