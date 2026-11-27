import { parseSync, Visitor } from 'oxc-parser';

/** './x.ts' -> './x.js', '../y.tsx' -> '../y.js', './z.mts' -> './z.mjs'; null when left alone. */
function rewriteSpecifier(specifier) {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return null; // bare, #imports
  if (/\.d\.[cm]?ts$/.test(specifier)) return null; // already a declaration file
  const match = /\.([cm]?)tsx?$/.exec(specifier);
  if (match === null) return null;
  return specifier.slice(0, match.index) + `.${match[1]}js`;
}

/** Rewrite the relative .ts/.tsx specifiers of an emitted .d.ts, splicing by AST span. */
export function rewriteDtsSpecifiers(code, filename) {
  const { program, errors } = parseSync(filename, code, { lang: 'dts', sourceType: 'module' });
  if (errors.length > 0) {
    throw new Error(`${filename}: ${errors.map((error) => error.message).join('; ')}`);
  }

  // Every string literal that names a module
  const literals = [];
  const source = (node) => {
    if (node.source != null) literals.push(node.source);
  };
  new Visitor({
    ImportDeclaration: source, // import ... from '...'
    ExportAllDeclaration: source, // export * from '...'
    ExportNamedDeclaration: source, // export { x } from '...'
    TSImportType: source, // import('...').T, typeof import('...')
    TSModuleDeclaration(node) {
      // declare module './a.ts' { ... }  (not `declare module Foo` / `namespace Foo`)
      if (node.id.type === 'Literal') literals.push(node.id);
    },
    TSExternalModuleReference(node) {
      literals.push(node.expression); // import x = require('...')
    },
  }).visit(program);

  // Splice from the end, so earlier spans stay valid; keep the original quotes
  literals.sort((a, b) => b.start - a.start);
  let result = code;
  for (const literal of literals) {
    const rewritten = rewriteSpecifier(literal.value);
    if (rewritten === null) continue;
    result = result.slice(0, literal.start + 1) + rewritten + result.slice(literal.end - 1);
  }
  return result;
}
