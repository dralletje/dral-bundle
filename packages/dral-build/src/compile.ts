import { stripTypeScriptTypes } from 'node:module';
import { mkdir, stat, writeFile, copyFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync, Visitor } from 'oxc-parser';
import type { Node } from 'oxc-parser';
import MagicString from 'magic-string';
import remapping from '@jridgewell/remapping';
import { resolveSpecifier, checkReachedFile } from './reach.ts';
import { outputNameFor, isCodeFile, isCommonJsFile } from './output-names.ts';
import type { Loading } from './loading.ts';
import type { MapSpecifier } from './index.ts';

// stripTypeScriptTypes is experimental on Node 24 and 26 and says so once per
// process. Strip mode is what Node itself runs .ts files with; silence only
// that one warning.
const emitWarning = process.emitWarning;
process.emitWarning = function (warning: string | Error, ...rest: any[]) {
  const text = typeof warning === 'string' ? warning : warning?.message;
  if (typeof text === 'string' && text.includes('stripTypeScriptTypes is an experimental feature')) return;
  return (emitWarning as any).call(process, warning, ...rest);
} as typeof process.emitWarning;

/**
 * Something the build writes to the output:
 * - code: a file Node runs (TypeScript stripped), at outputNameFor(path)
 * - asset: a file copied as it is
 * - module: the module a loader makes of a file Node cannot run as it is
 *   (a .txt, a .yaml), for these import attributes, at `output`
 *   ("data.yaml.js", "data.yaml.text.js" for `type: "text"`)
 */
export type Item =
  | { kind: 'code'; path: string }
  | { kind: 'asset'; path: string }
  | { kind: 'module'; path: string; attributes: Record<string, string>; output: string };

export function outputOf(item: Item): string {
  if (item.kind === 'code') return outputNameFor(item.path);
  if (item.kind === 'asset') return item.path;
  return item.output;
}

export interface CompileContext {
  packageDir: string;
  outDir: string;
  packageJson: any;
  loading: Loading;
  mapSpecifier: MapSpecifier;
}

function literalString(node: Node | null | undefined): string | undefined {
  if (node == null) return undefined;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0]?.value.cooked ?? undefined;
  return undefined;
}

function isImportMeta(node: Node | null | undefined): boolean {
  return node?.type === 'MetaProperty' && node.meta.name === 'import' && node.property.name === 'meta';
}

function isRelative(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../');
}

/**
 * "./x.ts?v=2" as its path and what follows it ("?v=2"). The first
 * character is never a suffix: "#incubator/x.ts" starts with its own "#".
 */
function splitSuffix(specifier: string): { base: string; suffix: string } {
  const after = specifier.slice(1).search(/[?#]/);
  if (after === -1) return { base: specifier, suffix: '' };
  return { base: specifier.slice(0, after + 1), suffix: specifier.slice(after + 1) };
}

/** A relative specifier for `target` (a path in the output) from `fromFile`'s folder. */
function relativeSpecifier(fromFile: string, target: string): string {
  const path = posix.relative(posix.dirname(fromFile), target);
  return path.startsWith('../') ? path : `./${path}`;
}

/** The import attributes written in `with { … }`, as a record. */
function attributesOf(nodes: any[] | null | undefined): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const node of nodes ?? []) {
    const key = node.key.type === 'Identifier' ? node.key.name : node.key.value;
    if (typeof node.value?.value === 'string') attributes[key] = node.value.value;
  }
  return attributes;
}

/** `import(x, { with: { … } })`'s attributes. */
function dynamicAttributesOf(options: any): Record<string, string> {
  if (options?.type !== 'ObjectExpression') return {};
  for (const property of options.properties) {
    const key = property.key?.type === 'Identifier' ? property.key.name : property.key?.value;
    if (property.type === 'Property' && key === 'with' && property.value.type === 'ObjectExpression') {
      return attributesOf(property.value.properties.map((inner: any) => ({ key: inner.key, value: inner.value })));
    }
  }
  return {};
}

/** A loader's inline source map at the end of its source: cut off and parsed. */
function takeInlineMap(source: string): { source: string; map: any | null } {
  const match = source.match(/\n?\/\/# sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]+)\s*$/);
  if (match === null) return { source, map: null };
  return {
    source: source.slice(0, match.index) + '\n',
    map: JSON.parse(Buffer.from(match[1]!, 'base64').toString('utf-8')),
  };
}

type Reference =
  | { kind: 'import'; specifier: string; attributes: Record<string, string>; node: any; attributesRange: [number, number] | null; dynamic: boolean }
  | { kind: 'resolve'; specifier: string; node: any }
  | { kind: 'url'; specifier: string; node: any; worker: boolean };

/**
 * Write an item to the output. Returns the items its code references
 * (imports, import.meta.resolve, new URL), for the build to write next.
 */
export async function compileItem(item: Item, context: CompileContext): Promise<Item[]> {
  const { packageDir, outDir } = context;
  const output = outputOf(item);
  await mkdir(dirname(join(outDir, output)), { recursive: true });

  if (item.kind === 'asset') {
    await copyFile(join(packageDir, item.path), join(outDir, output));
    return [];
  }

  let format: string | undefined;
  let source: string;
  let fromLoader: boolean;
  if (item.kind === 'code') {
    if (isCommonJsFile(item.path)) {
      throw new Error(`${item.path}: CommonJS is not supported: the build writes ESM only. Use .js, .mjs, .ts or .mts with import and export`);
    }
    const loaded = await context.loading.load(item.path, {});
    if (!loaded.ok) {
      const code = loaded.code ? ` (${loaded.code})` : '';
      throw new Error(`${item.path}: ${loaded.error}${code}. Node cannot run it as it is: a loader can (see "Loaders" in dral-build's README)`);
    }
    ({ format, source, fromLoader } = loaded);
  } else {
    const loaded = await context.loading.loaderModule(item.path, item.attributes);
    if (loaded === null) throw new Error(`${item.path}: no loader makes a module of it any more`);
    ({ format, source } = loaded);
    fromLoader = true;
  }

  if (format === 'json' || format === 'wasm') {
    // A code file a loader answers as data: nothing to compile
    await copyFile(join(packageDir, item.path), join(outDir, output));
    return [];
  }
  if (format === 'commonjs' || format === 'commonjs-typescript') {
    throw new Error(`${item.path}: loaded as CommonJS (format "${format}"), which the build does not support: it writes ESM only`);
  }
  const typescript = format === 'module-typescript';
  if (format !== 'module' && !typescript) {
    throw new Error(`${item.path}: loaded as format "${format}", which the build cannot write as code`);
  }

  // A loader's own map, from the file to what it returned
  const inline = fromLoader ? takeInlineMap(source) : { source, map: null };
  const original = inline.source;

  let code = original;
  if (typescript) {
    try {
      // Types become spaces: every other character keeps its line and column
      code = stripTypeScriptTypes(original, { mode: 'strip' });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const errorCode = typeof error === 'object' && error !== null && 'code' in error ? ` (${String(error.code)})` : '';
      throw new Error(`${item.path}: ${message}${errorCode}. Node only strips types: a loader can compile this`);
    }
  }

  const parsed = parseSync(output, code, { lang: 'js', sourceType: 'module' });
  if (parsed.errors.length > 0) {
    throw new Error(`${item.path}: not JavaScript after stripping types, so the build cannot find its imports: ${parsed.errors.map((error) => error.message).join('; ')}. A loader can compile it`);
  }

  const references: Reference[] = [];
  const workerUrls = new Set<any>();

  new Visitor({
    ImportDeclaration(node: any) {
      references.push({ kind: 'import', specifier: node.source.value, attributes: attributesOf(node.attributes), node: node.source, attributesRange: node.attributes?.length ? [node.source.end, node.end] : null, dynamic: false });
    },
    ExportNamedDeclaration(node: any) {
      if (node.source === null) return;
      references.push({ kind: 'import', specifier: node.source.value, attributes: attributesOf(node.attributes), node: node.source, attributesRange: node.attributes?.length ? [node.source.end, node.end] : null, dynamic: false });
    },
    ExportAllDeclaration(node: any) {
      references.push({ kind: 'import', specifier: node.source.value, attributes: attributesOf(node.attributes), node: node.source, attributesRange: node.attributes?.length ? [node.source.end, node.end] : null, dynamic: false });
    },
    ImportExpression(node: any) {
      // A computed path is left as it is: the build cannot know what it loads
      const specifier = literalString(node.source);
      if (specifier === undefined) return;
      references.push({ kind: 'import', specifier, attributes: dynamicAttributesOf(node.options), node: node.source, attributesRange: node.options ? [node.source.end, node.options.end] : null, dynamic: true });
    },
    CallExpression(node: any) {
      // require() is not followed: the build writes ESM only
      const callee = node.callee;
      if (callee.type === 'MemberExpression' && !callee.computed && callee.property.name === 'resolve' && isImportMeta(callee.object)) {
        const first = node.arguments[0];
        if (first == null || first.type === 'SpreadElement') return;
        const specifier = literalString(first);
        if (specifier === undefined) return;
        references.push({ kind: 'resolve', specifier, node: first });
      }
    },
    NewExpression(node: any) {
      const callee = node.callee;
      const name =
        callee.type === 'Identifier' ? callee.name :
        callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier' ? callee.property.name :
        null;
      if ((name === 'Worker' || name === 'SharedWorker') && node.arguments[0]?.type === 'NewExpression') {
        workerUrls.add(node.arguments[0]);
      }
      if (callee.type !== 'Identifier' || callee.name !== 'URL') return;
      const [first, second] = node.arguments;
      if (second == null || second.type !== 'MemberExpression' || second.computed || second.property.name !== 'url' || !isImportMeta(second.object)) return;
      const specifier = literalString(first);
      if (specifier === undefined) return;
      if (!isRelative(specifier) && specifier !== '.' && specifier !== '..') return;
      // Visited after the new Worker(…) around it, so workerUrls is complete for it
      references.push({ kind: 'url', specifier, node: first, worker: workerUrls.has(node) });
    },
  }).visit(parsed.program);

  const s = new MagicString(code);
  const reached: Item[] = [];

  /** Replace a string literal's text; only the changed end when only the extension changes. */
  const rewriteLiteral = (node: any, from: string, to: string) => {
    if (from === to) return;
    let common = 0;
    while (common < from.length && common < to.length && from[common] === to[common]) common++;
    const writtenAsIs = code.slice(node.start + 1, node.end - 1) === from;
    if (writtenAsIs && from.length - common === 0) {
      // "./x.txt" -> "./x.txt.text.js": only added at the end
      s.appendLeft(node.end - 1, to.slice(common));
    } else if (writtenAsIs && from.length - common <= 5 && to.length - common <= 5) {
      // ".ts" -> ".js": the quotes and the path keep their mappings
      const end = node.end - 1;
      s.overwrite(end - (from.length - common), end, to.slice(common));
    } else {
      s.overwrite(node.start, node.end, JSON.stringify(to));
    }
  };

  for (const reference of references) {
    if (reference.kind === 'url') {
      const { specifier } = reference;
      const target = posix.normalize(posix.join(posix.dirname(item.path), specifier));
      const where = `${item.path}: new URL("${specifier}", import.meta.url) points at ${target}`;
      const isFolderReference = specifier === '.' || specifier === '..' || specifier.endsWith('/');
      if ((target === '..' || target.startsWith('../')) && !isFolderReference) {
        throw new Error(`${where}, which is outside the package`);
      }
      let isDirectory: boolean;
      try {
        isDirectory = (await stat(join(packageDir, target))).isDirectory();
      } catch {
        throw new Error(`${where}, which does not exist`);
      }
      if (isDirectory) continue;
      if (reference.worker && isCodeFile(target)) {
        reached.push({ kind: 'code', path: target });
        rewriteLiteral(reference.node, specifier, relativeSpecifier(item.path, outputNameFor(target)));
      } else if (isCodeFile(target)) {
        throw new Error(`${where}, which the build compiles: a plain new URL gets the file as it is. To run it as a worker, pass the new URL straight to new Worker(…) or new SharedWorker(…)`);
      } else {
        reached.push({ kind: 'asset', path: target });
      }
      continue;
    }

    const { specifier } = reference;
    const attributes = reference.kind === 'import' ? reference.attributes : {};
    const what = reference.kind === 'import' ? `import "${specifier}"` : `import.meta.resolve("${specifier}")`;

    // A package or a builtin: not this build's, unless mapSpecifier points it elsewhere
    if (!isRelative(specifier) && !specifier.startsWith('#')) {
      if (specifier.startsWith('/') || (/^[a-z][a-z0-9+.-]*:/i.test(specifier) && !specifier.startsWith('node:'))) continue;
      const mapped = context.mapSpecifier(specifier, item.path);
      if (mapped !== undefined) s.overwrite(reference.node.start, reference.node.end, JSON.stringify(mapped));
      continue;
    }

    if (specifier.startsWith('#')) {
      // Through "imports", which package.json keeps (rewritten to the output
      // names). A pattern ("#incubator/*") keeps the specifier's own
      // extension, so "#incubator/x.ts" becomes "#incubator/x.js" too.
      for (const target of resolveSpecifier(specifier, item.path, context.packageJson)) {
        await checkReachedFile(packageDir, target, `${item.path}: ${what} points at`);
        reached.push(isCodeFile(target) ? { kind: 'code', path: target } : { kind: 'asset', path: target });
      }
      const { base, suffix } = splitSuffix(specifier);
      rewriteLiteral(reference.node, specifier, outputNameFor(base) + suffix);
      continue;
    }

    const { base, suffix } = splitSuffix(specifier);
    let target = posix.normalize(posix.join(posix.dirname(item.path), base));
    let redirected = false;
    // The attributes Node keeps the module under: a resolve hook may change them
    let resolvedAttributes = attributes;
    if (context.loading.hasLoaders) {
      const resolved = await context.loading.resolve(specifier, item.path, attributes);
      resolvedAttributes = resolved.attributes;
      if (resolved.target !== null && resolved.target !== target) {
        target = resolved.target;
        redirected = true;
      }
    }
    await checkReachedFile(packageDir, target, `${item.path}: ${what} points at`);

    if (isCodeFile(target)) {
      reached.push({ kind: 'code', path: target });
      const rewritten = redirected ? relativeSpecifier(item.path, outputNameFor(target)) : outputNameFor(base);
      rewriteLiteral(reference.node, specifier, rewritten + suffix);
      continue;
    }

    const loaderModule = context.loading.hasLoaders ? await context.loading.loaderModule(target, resolvedAttributes) : null;
    if (loaderModule === null) {
      reached.push({ kind: 'asset', path: target });
      if (redirected) rewriteLiteral(reference.node, specifier, relativeSpecifier(item.path, target) + suffix);
      continue;
    }

    if (suffix !== '') {
      throw new Error(`${item.path}: ${what} has a query or fragment, on a file a loader makes a module of: not supported yet`);
    }
    // One module per file and `type`, as Node keeps them: "data.yaml.js"
    // without a type, "data.yaml.text.js" for `type: "text"`
    const type = resolvedAttributes.type;
    const moduleOutput = `${target}${type ? `.${type}` : ''}.js`;
    reached.push({ kind: 'module', path: target, attributes: resolvedAttributes, output: moduleOutput });
    rewriteLiteral(reference.node, specifier, relativeSpecifier(item.path, moduleOutput));
    // Node refuses `type: "text"` and the like on a .js module: the output is plain JavaScript now
    if (reference.kind === 'import' && reference.attributesRange !== null) {
      const [from, to] = reference.attributesRange;
      if (reference.dynamic) {
        // import("./x", { with: … }): drop the options argument
        s.remove(from, to);
      } else {
        const close = code.slice(from, to).lastIndexOf('}');
        if (close !== -1) s.remove(from, from + close + 1);
      }
    }
  }

  // The map sits next to the file; without this comment browsers and Node
  // (--enable-source-maps) never look for it. After the last line, so every
  // mapping above stays as it is.
  const edited = s.toString();
  const finalCode = `${edited.endsWith('\n') ? edited : `${edited}\n`}//# sourceMappingURL=${encodeURIComponent(posix.basename(output))}.map\n`;
  await writeFile(join(outDir, output), finalCode, 'utf-8');

  // Stripping kept every position, so the edits' map is the map from the source
  const sourceName = posix.relative(posix.dirname(output), item.path);
  let map: any = JSON.parse(
    s.generateMap({ source: sourceName, file: posix.basename(output), hires: 'boundary', includeContent: false }).toString(),
  );
  map.sourcesContent = [original];
  if (inline.map !== null) {
    map = JSON.parse(JSON.stringify(remapping([map, inline.map], () => null)));
    map.file = posix.basename(output);
    // A loader names its sources as it likes (absolute paths, file: URLs): as paths from the output file instead
    map.sources = map.sources.map((mapSource: string | null) => {
      if (mapSource == null) return mapSource;
      const path = mapSource.startsWith('file:') ? fileURLToPath(mapSource) : isAbsolute(mapSource) ? mapSource : null;
      if (path === null) return mapSource;
      const inPackage = relative(packageDir, path).split(sep).join(posix.sep);
      return posix.relative(posix.dirname(output), inPackage);
    });
  }
  await writeFile(join(outDir, output) + '.map', JSON.stringify(map), 'utf-8');

  return reached;
}

