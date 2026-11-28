import { parseSync, Visitor } from 'oxc-parser';
import type { MapSpecifier } from './index.ts';
import { outputNameFor } from './output-names.ts';

/**
 * Every place a declaration file names a module, found in its syntax tree,
 * with the place of the string (quotes included) in the code:
 * - import … from, export … from, export * from
 * - import("./x.ts") types, written by hand or by tsc (also `typeof import`)
 * - declare module "./x.ts" { … } (an augmentation of a package file)
 * - import x = require("./x.ts")
 */
export function declarationSpecifiers(code: string, file: string): { value: string; start: number; end: number }[] {
  const parsed = parseSync(file, code, { lang: 'dts', sourceType: 'module' });
  if (parsed.errors.length > 0) {
    throw new Error(`${file}: could not parse the declarations: ${parsed.errors.map((error) => error.message).join('; ')}`);
  }

  const specifiers: { value: string; start: number; end: number }[] = [];
  new Visitor({
    ImportDeclaration(node) {
      specifiers.push(node.source);
    },
    ExportAllDeclaration(node) {
      specifiers.push(node.source);
    },
    ExportNamedDeclaration(node) {
      if (node.source !== null) {
        specifiers.push(node.source);
      }
    },
    TSImportType(node) {
      if (node.source.type === 'Literal') {
        specifiers.push(node.source);
      }
    },
    TSModuleDeclaration(node) {
      if (node.id.type === 'Literal') {
        specifiers.push(node.id);
      }
    },
    TSExternalModuleReference(node) {
      specifiers.push(node.expression);
    },
  }).visit(parsed.program);
  return specifiers;
}

/**
 * In a .d.ts, point every relative .ts/.tsx module specifier at the .js the
 * build writes for it, as the compiled JavaScript already does (tsc keeps
 * `.ts` in declarations, rewriteRelativeImportExtensions or not).
 *
 * Relative and #imports specifiers get the output's extension (a "#x/*"
 * pattern keeps the specifier's own). Bare specifiers (packages) and .d.ts
 * specifiers stay as they are, and so do comments and string types, except
 * that a bare specifier goes through `mapSpecifier` (see index.ts).
 */
export function rewriteDeclarationImports(code: string, file: string, mapSpecifier: MapSpecifier): string {
  const specifiers = declarationSpecifiers(code, file);

  let result = code;
  for (const specifier of specifiers.toSorted((a, b) => b.start - a.start)) {
    let rewritten: string | undefined;
    const isRelative = specifier.value.startsWith('./') || specifier.value.startsWith('../');
    if (isRelative || specifier.value.startsWith('#')) {
      // As the JavaScript is written: ./x.ts to ./x.js, ./x.mts to ./x.mjs,
      // #incubator/x.ts to #incubator/x.js (a pattern keeps the extension)
      rewritten = outputNameFor(specifier.value);
      if (rewritten === specifier.value) continue;
    } else {
      rewritten = mapSpecifier(specifier.value, file);
      if (rewritten === undefined) continue;
    }
    // Inside the quotes, so the quote style tsc chose stays
    result = result.slice(0, specifier.start + 1) + rewritten + result.slice(specifier.end - 1);
  }
  return result;
}
