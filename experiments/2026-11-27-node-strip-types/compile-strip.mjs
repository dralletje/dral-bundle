// Prototype: compile one package file the way Node would run it, no esbuild.
//
//   source (disk, or a loader's answer with its format)
//     -> module.stripTypeScriptTypes(code, { mode: 'strip' })   (TS only; keeps every position)
//     -> oxc-parser walk of the stripped code + magic-string edits (specifiers)
//     -> map = magic-string's map alone (strip moved nothing), sourcesContent = the TS source
//
// No JSX, no lowering, no decorators: a .tsx/.jsx needs a loader that turns it
// into JS (format 'module'), or the file fails like it does in Node.
import { stripTypeScriptTypes } from 'node:module';
import { parseSync, Visitor } from 'oxc-parser';
import MagicString from 'magic-string';
import remapping from '@jridgewell/remapping';
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

// stripTypeScriptTypes prints one ExperimentalWarning per process (Node 24 and
// 26). dral-build would silence exactly that one.
const originalEmit = process.emitWarning;
process.emitWarning = function (warning, ...rest) {
  const text = typeof warning === 'string' ? warning : warning?.message;
  if (/stripTypeScriptTypes is an experimental feature/.test(text ?? '')) return;
  return originalEmit.call(this, warning, ...rest);
};

/** Output file name: what Node would run in its place. */
export function outputNameFor(file) {
  if (file.endsWith('.d.ts') || file.endsWith('.d.mts') || file.endsWith('.d.cts')) return file;
  if (/\.tsx?$/.test(file) || /\.jsx$/.test(file)) return file.replace(/\.[tj]sx?$/, '.js');
  if (file.endsWith('.mts')) return file.slice(0, -4) + '.mjs';
  if (file.endsWith('.cts')) return file.slice(0, -4) + '.cjs';
  return file;
}

/** Node's format for a file on disk with no loader (package "type": "module"). */
export function defaultFormat(file) {
  if (/\.(ts|mts)$/.test(file)) return 'module-typescript';
  if (file.endsWith('.cts')) return 'commonjs-typescript';
  if (/\.(js|mjs)$/.test(file)) return 'module';
  if (file.endsWith('.cjs')) return 'commonjs';
  if (file.endsWith('.json')) return 'json';
  if (file.endsWith('.wasm')) return 'wasm';
  return undefined; // .tsx, .jsx, .txt: Node has no format (ERR_UNKNOWN_FILE_EXTENSION)
}

/** Specifier rewrite for a relative import of a file the build compiles. */
export function rewriteRelative(specifier) {
  if (!/^\.\.?\//.test(specifier)) return undefined;
  if (/\.d\.[mc]?ts$/.test(specifier)) return undefined;
  if (/\.(tsx?|jsx)$/.test(specifier)) return specifier.replace(/\.(tsx?|jsx)$/, '.js');
  if (specifier.endsWith('.mts')) return specifier.slice(0, -4) + '.mjs';
  if (specifier.endsWith('.cts')) return specifier.slice(0, -4) + '.cjs';
  return undefined;
}

const literalString = (node) =>
  node?.type === 'Literal' && typeof node.value === 'string' ? node.value
  : node?.type === 'TemplateLiteral' && node.expressions.length === 0 ? node.quasis[0]?.value.cooked
  : undefined;

const isImportMeta = (node) =>
  node?.type === 'MetaProperty' && node.meta.name === 'import' && node.property.name === 'meta';

export class UnsupportedSyntax extends Error {}

/**
 * @param {object} o
 * @param {string} o.filePath      package-relative ("src/x.ts")
 * @param {string} o.packageDir
 * @param {string} [o.source]      a loader's source; read from disk otherwise
 * @param {string} [o.format]      a loader's format; Node's default for the extension otherwise
 * @param {(s: string, from: string) => string|undefined} [o.mapSpecifier]
 * @param {(s: string, attrs: object) => {specifier: string, dropAttributes?: boolean}|undefined} [o.redirect]
 */
export async function compileStrip({ filePath, packageDir, source, format, inputMap, mapSpecifier = () => undefined, redirect = () => undefined }) {
  const original = source ?? (await readFile(join(packageDir, filePath), 'utf-8'));
  format ??= defaultFormat(filePath);
  const outputName = outputNameFor(filePath);
  const timings = {};

  if (format === undefined) {
    // What Node says for a .tsx without a loader
    const error = new UnsupportedSyntax(`Unknown file extension "${posix.extname(filePath)}" for ${filePath}: Node cannot run it without a loader (ERR_UNKNOWN_FILE_EXTENSION)`);
    error.code = 'ERR_UNKNOWN_FILE_EXTENSION';
    throw error;
  }

  // 1. strip
  let code = original;
  let t = performance.now();
  if (format === 'module-typescript' || format === 'commonjs-typescript') {
    code = stripTypeScriptTypes(original, { mode: 'strip' }); // throws ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX / ERR_INVALID_TYPESCRIPT_SYNTAX
  }
  timings.strip = performance.now() - t;
  const samePositions = code.length === original.length;

  // 2. walk + edit
  t = performance.now();
  const commonjs = format === 'commonjs' || format === 'commonjs-typescript';
  const parsed = parseSync(outputName, code, { lang: 'js', sourceType: commonjs ? 'commonjs' : 'module' });
  timings.parse = performance.now() - t;
  const errors = parsed.errors.map((error) => 'parse: ' + error.message);
  const s = new MagicString(code);
  const specifiers = [];
  const imports = [];
  const resolveSpecifiers = [];
  const urlTargets = [];
  const workerUrlNodes = new Set();

  const overwriteExtension = (node, from, to) => {
    // common prefix ("./x."), then the rest of the old extension -> the new one
    let i = 0;
    while (i < from.length && from[i] === to[i]) i++;
    const end = node.end - 1; // before the closing quote
    s.overwrite(end - (from.length - i), end, to.slice(i));
  };

  const rewriteSpecifier = (sourceNode, attributesNode, ownerNode) => {
    const specifier = literalString(sourceNode);
    if (specifier === undefined) return;
    const attributes = Object.fromEntries((attributesNode ?? []).map((a) => [a.key.name ?? a.key.value, a.value.value]));
    imports.push({ specifier, attributes });
    const redirected = redirect(specifier, attributes);
    if (redirected) {
      specifiers.push(specifier);
      s.overwrite(sourceNode.start, sourceNode.end, JSON.stringify(redirected.specifier));
      if (redirected.dropAttributes && attributesNode?.length) {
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
    const rewritten = rewriteRelative(specifier);
    if (rewritten !== undefined) {
      // only the extension: the quotes and the path keep their positions and mappings
      overwriteExtension(sourceNode, specifier, rewritten);
    }
  };

  new Visitor({
    ImportDeclaration(node) { rewriteSpecifier(node.source, node.attributes, node); },
    ExportNamedDeclaration(node) { if (node.source) rewriteSpecifier(node.source, node.attributes, node); },
    ExportAllDeclaration(node) { rewriteSpecifier(node.source, node.attributes, node); },
    ImportExpression(node) { rewriteSpecifier(node.source, null, node); },
    CallExpression(node) {
      if (node.callee.type === 'Identifier' && node.callee.name === 'require' && node.arguments.length === 1) {
        rewriteSpecifier(node.arguments[0], null, node);
      }
      const callee = node.callee;
      if (callee.type === 'MemberExpression' && !callee.computed && callee.property.name === 'resolve' && isImportMeta(callee.object)) {
        const first = node.arguments[0];
        const specifier = literalString(first);
        if (specifier === undefined) return;
        resolveSpecifiers.push(specifier);
        const rewritten = rewriteRelative(specifier);
        if (rewritten !== undefined) overwriteExtension(first, specifier, rewritten);
        else if (/^[^.#/]/.test(specifier)) {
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
        const rewritten = rewriteRelative(specifier);
        if (workerUrlNodes.has(node) && rewritten !== undefined) overwriteExtension(first, specifier, rewritten);
      }
    },
  }).visit(parsed.program);
  timings.walk = performance.now() - t - timings.parse;

  // 3. map: strip kept every position, so magic-string's map (stripped -> final)
  //    is already the map from the TS source
  t = performance.now();
  const map = s.generateMap({ source: posix.relative(posix.dirname(outputName), filePath), file: posix.basename(outputName), hires: 'boundary', includeContent: false });
  map.sourcesContent = [original];
  let finalMap = JSON.parse(map.toString());
  if (inputMap) {
    // a loader's own map (its source -> what it returned) under ours
    finalMap = JSON.parse(JSON.stringify(remapping([finalMap, inputMap], () => null)));
    finalMap.file = posix.basename(outputName);
  }
  const out = s.toString();
  timings.map = performance.now() - t;

  return {
    code: out,
    map: finalMap,
    imports,
    outputName,
    format,
    specifiers,
    resolveSpecifiers,
    urlTargets,
    samePositions,
    // .ts->.js and .mts->.mjs keep the length, so most outputs keep every column
    outputSameLength: out.length === original.length,
    errors,
    timings,
  };
}
