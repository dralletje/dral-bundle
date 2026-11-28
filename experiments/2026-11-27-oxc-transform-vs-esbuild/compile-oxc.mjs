// Prototype: compile one package file without esbuild.
//
//   source (disk, or a loader's answer)
//     -> oxc-transform (strip TS, JSX automatic, lower to target) + map A
//     -> oxc-parser walk of the OUTPUT + magic-string edits    + map B
//     -> @jridgewell/remapping([B, A])                          = final map
//
// One AST walk does what dral-build does today in three places:
// rewritePathsPlugin (import specifiers), rewriteUrlReferences (new Worker(new
// URL)) and rewriteResolveReferences (import.meta.resolve).

import { transformSync } from 'oxc-transform';
import { parseSync, Visitor } from 'oxc-parser';
import MagicString from 'magic-string';
import remapping from '@jridgewell/remapping';
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

/** Same rule as dral-build's getNodeTarget(). */
export function nodeTarget(packageJson) {
  const match = String(packageJson?.engines?.node ?? '').match(/(\d+)/);
  return match ? `node${match[1]}` : 'esnext';
}

function langFor(file) {
  if (/\.[mc]?tsx$/.test(file)) return 'tsx';
  if (/\.[mc]?ts$/.test(file)) return 'ts';
  if (/\.jsx$/.test(file)) return 'jsx';
  return 'js';
}

export function outputNameFor(file) {
  if (/\.tsx?$/.test(file) && !file.endsWith('.d.ts')) return file.replace(/\.tsx?$/, '.js');
  if (/\.jsx$/.test(file)) return file.replace(/\.jsx$/, '.js');
  return file;
}

const literalString = (node) =>
  node?.type === 'Literal' && typeof node.value === 'string' ? node.value
  : node?.type === 'TemplateLiteral' && node.expressions.length === 0 ? node.quasis[0]?.value.cooked
  : undefined;

const isImportMeta = (node) =>
  node?.type === 'MetaProperty' && node.meta.name === 'import' && node.property.name === 'meta';

/**
 * @param {object} options
 * @param {string} options.filePath     package-relative source path ("src/x.ts")
 * @param {string} options.packageDir
 * @param {string} [options.target]     "node22" | "esnext" | ...
 * @param {string} [options.source]     source text (a loader's answer); read from disk otherwise
 * @param {(specifier: string, fromFile: string) => string | undefined} [options.mapSpecifier]
 * @param {(specifier: string, attributes: Record<string,string>) => {specifier: string, dropAttributes?: boolean} | undefined} [options.redirect]
 *        for loader-produced modules: point an import elsewhere (greeting.txt -> greeting.txt.js)
 * @param {object} [options.transformOptions] extra oxc-transform options
 */
/**
 * The tsconfig settings esbuild reads on its own that change emitted JS,
 * mapped to oxc-transform options (oxc-transform reads no tsconfig).
 */
export function optionsFromTsconfig(compilerOptions = {}) {
  const options = { typescript: {}, assumptions: {} };
  if (compilerOptions.experimentalDecorators) {
    options.decorator = { legacy: true, emitDecoratorMetadata: !!compilerOptions.emitDecoratorMetadata };
  }
  // esbuild: useDefineForClassFields defaults to true unless target < ES2022
  const target = String(compilerOptions.target ?? 'esnext').toLowerCase();
  const defineDefault = !/^es(3|5|6|2015|2016|2017|2018|2019|2020|2021)$/.test(target);
  if ((compilerOptions.useDefineForClassFields ?? defineDefault) === false) {
    options.assumptions.setPublicClassFields = true;
    options.typescript.removeClassFieldsWithoutInitializer = true;
  }
  if (compilerOptions.verbatimModuleSyntax || compilerOptions.preserveValueImports) {
    options.typescript.onlyRemoveTypeImports = true;
  }
  if (compilerOptions.jsxImportSource) options.jsx = { runtime: 'automatic', importSource: compilerOptions.jsxImportSource };
  return options;
}

export async function compileOxc({ filePath, packageDir, target = 'esnext', source, mapSpecifier = () => undefined, redirect = () => undefined, transformOptions = {} }) {
  const original = source ?? (await readFile(join(packageDir, filePath), 'utf-8'));
  const outputName = outputNameFor(filePath);

  // 1. oxc-transform
  const transformed = transformSync(filePath, original, {
    lang: langFor(filePath),
    sourceType: filePath.endsWith('.cjs') ? 'commonjs' : 'module',
    target,
    jsx: { runtime: 'automatic' },
    sourcemap: true,
    ...transformOptions,
  });
  const errors = transformed.errors.map((error) => error.message);

  // 2. walk the transformed output, edit with magic-string
  const code = transformed.code;
  const parsed = parseSync(outputName, code, { lang: 'js', sourceType: 'module' });
  errors.push(...parsed.errors.map((error) => 'reparse: ' + error.message));
  const s = new MagicString(code);
  const specifiers = [];          // like rewritePathsPlugin
  const resolveSpecifiers = [];   // like rewriteResolveReferences
  const urlTargets = [];          // like rewriteUrlReferences (no stat checks here)
  const workerUrlNodes = new Set();

  const rewriteSpecifier = (sourceNode, attributesNode, ownerNode) => {
    const specifier = literalString(sourceNode);
    if (specifier === undefined) return;
    const attributes = Object.fromEntries((attributesNode ?? []).map((a) => [a.key.name ?? a.key.value, a.value.value]));
    const redirected = redirect(specifier, attributes);
    if (redirected) {
      specifiers.push(specifier);
      s.overwrite(sourceNode.start, sourceNode.end, JSON.stringify(redirected.specifier));
      if (redirected.dropAttributes && attributesNode?.length) {
        // ` with { type: "text" }` sits between the source and the end of the statement
        const tail = code.slice(sourceNode.end, ownerNode.end);
        const withAt = tail.search(/\s*with\s*\{/);
        const closeAt = tail.indexOf('}', withAt);
        if (withAt >= 0) s.remove(sourceNode.end + withAt, sourceNode.end + closeAt + 1);
      }
      return;
    }
    if (/^[^.#/]/.test(specifier)) {
      const mapped = mapSpecifier(specifier, filePath);
      if (mapped !== undefined) {
        s.overwrite(sourceNode.start, sourceNode.end, JSON.stringify(mapped));
        return;
      }
    }
    specifiers.push(specifier);
    if (/^\.\.?\//.test(specifier) && /\.tsx?$/.test(specifier)) {
      s.overwrite(sourceNode.start, sourceNode.end, JSON.stringify(specifier.replace(/\.tsx?$/, '.js')));
    }
  };

  new Visitor({
    ImportDeclaration(node) { rewriteSpecifier(node.source, node.attributes, node); },
    ExportNamedDeclaration(node) { if (node.source) rewriteSpecifier(node.source, node.attributes, node); },
    ExportAllDeclaration(node) { rewriteSpecifier(node.source, node.attributes, node); },
    ImportExpression(node) { rewriteSpecifier(node.source, null, node); },
    CallExpression(node) {
      // require("x") (esbuild's onResolve sees these too)
      if (node.callee.type === 'Identifier' && node.callee.name === 'require' && node.arguments.length === 1) {
        rewriteSpecifier(node.arguments[0], null, node);
      }
      // import.meta.resolve("x")
      const callee = node.callee;
      if (callee.type === 'MemberExpression' && !callee.computed && callee.property.name === 'resolve' && isImportMeta(callee.object)) {
        const first = node.arguments[0];
        const specifier = literalString(first);
        if (specifier === undefined) return;
        resolveSpecifiers.push(specifier);
        if (/^\.\.?\//.test(specifier) && /\.tsx?$/.test(specifier)) {
          s.overwrite(first.start, first.end, JSON.stringify(specifier.replace(/\.tsx?$/, '.js')));
        } else if (/^[^.#/]/.test(specifier)) {
          const mapped = mapSpecifier(specifier, filePath);
          if (mapped !== undefined) s.overwrite(first.start, first.end, JSON.stringify(mapped));
        }
      }
    },
    NewExpression(node) {
      const callee = node.callee;
      const ctor = callee.type === 'Identifier' ? callee.name : callee.type === 'MemberExpression' && !callee.computed ? callee.property.name : null;
      if ((ctor === 'Worker' || ctor === 'SharedWorker') && node.arguments[0]?.type === 'NewExpression') workerUrlNodes.add(node.arguments[0]);
      if (callee.type === 'Identifier' && callee.name === 'URL') {
        const [first, second] = node.arguments;
        const isMetaUrl = second?.type === 'MemberExpression' && second.property?.name === 'url' && isImportMeta(second.object);
        const specifier = literalString(first);
        if (!isMetaUrl || specifier === undefined || !/^\.\.?(\/|$)/.test(specifier)) return;
        urlTargets.push(posix.normalize(posix.join(posix.dirname(filePath), specifier)));
        // Visitor visits the outer `new Worker` first, so workerUrlNodes is filled by now
        if (workerUrlNodes.has(node) && /\.(tsx?|jsx)$/.test(specifier)) {
          s.overwrite(first.start, first.end, JSON.stringify(specifier.replace(/\.(tsx?|jsx)$/, '.js')));
        }
      }
    },
  }).visit(parsed.program);

  // 3. compose maps: magic-string (transformed -> final) over oxc (source -> transformed)
  const editMap = s.generateMap({ source: filePath, hires: 'boundary', includeContent: false });
  const oxcMap = transformed.map;
  const map = remapping([editMap, oxcMap], () => null);
  map.file = posix.basename(outputName);
  map.sources = [posix.relative(posix.dirname(outputName), filePath)];
  map.sourcesContent = [original];

  return {
    code: s.toString(),
    map: JSON.parse(JSON.stringify(map)),
    outputName,
    specifiers,
    resolveSpecifiers,
    urlTargets,
    helpersUsed: transformed.helpersUsed,
    errors,
  };
}
