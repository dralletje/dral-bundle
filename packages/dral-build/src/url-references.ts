import { parseSync, Visitor } from 'oxc-parser';
import type { Expression, NewExpression } from 'oxc-parser';
import { stat } from 'node:fs/promises';
import { join, posix } from 'node:path';

/** `new Worker(…)` or `new SharedWorker(…)`, also as `worker_threads.Worker`. */
function isWorkerConstructor(node: NewExpression): boolean {
  const callee = node.callee;
  const name =
    callee.type === 'Identifier' ? callee.name :
    callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier' ? callee.property.name :
    null;
  return name === 'Worker' || name === 'SharedWorker';
}

function isImportMetaUrl(node: Expression): boolean {
  return (
    node.type === 'MemberExpression' &&
    !node.computed &&
    node.property.type === 'Identifier' &&
    node.property.name === 'url' &&
    node.object.type === 'MetaProperty' &&
    node.object.meta.name === 'import' &&
    node.object.property.name === 'meta'
  );
}

/**
 * The literal string of a `new URL("<literal>", import.meta.url)`, with its
 * place in the code, or null for any other expression.
 */
function urlReference(node: NewExpression): { specifier: string; start: number; end: number } | null {
  if (node.callee.type !== 'Identifier' || node.callee.name !== 'URL') return null;
  const [first, second] = node.arguments;
  if (first == null || second == null) return null;
  if (second.type === 'SpreadElement' || !isImportMetaUrl(second)) return null;

  if (first.type === 'Literal' && typeof first.value === 'string') {
    return { specifier: first.value, start: first.start, end: first.end };
  }
  if (first.type === 'TemplateLiteral' && first.expressions.length === 0) {
    const cooked = first.quasis[0]?.value.cooked;
    if (cooked == null) return null;
    return { specifier: cooked, start: first.start, end: first.end };
  }
  return null;
}

/**
 * `new URL("./x", import.meta.url)` is how code names a file next to it, and
 * the only such reference a build can see besides imports. In compiled
 * JavaScript, find every relative one and return its target file, so the
 * build follows it into the output.
 *
 * Two kinds, as in Vite:
 * - Passed straight to `new Worker(…)` or `new SharedWorker(…)`: the target
 *   is code, so a TypeScript/JSX source is pointed at its compiled .js (Node
 *   does not strip types inside node_modules).
 * - Anywhere else: the file as it is (an asset). A target the build compiles
 *   (.ts, .tsx, .jsx, .js, .mjs, .cjs) fails the build, since the file at that
 *   URL is not the file as it was written.
 *
 * Computed URLs, absolute URLs and folders ("." or "..") are left alone.
 *
 * Rewriting .tsx to .js shortens the line by one character, which moves the
 * source map columns after it on that line by one.
 */
export async function rewriteUrlReferences(
  code: string,
  sourceFile: string,
  packageDir: string,
): Promise<{ code: string; targets: string[] }> {
  const parsed = parseSync(sourceFile, code, { lang: 'js', sourceType: 'module' });
  if (parsed.errors.length > 0) {
    throw new Error(`${sourceFile}: could not parse the compiled code: ${parsed.errors.map((error) => error.message).join('; ')}`);
  }

  const references: { specifier: string; start: number; end: number; node: NewExpression }[] = [];
  // The new URL nodes passed straight to a worker constructor
  const workerUrls = new Set<NewExpression>();
  new Visitor({
    NewExpression(node) {
      const first = node.arguments[0];
      if (isWorkerConstructor(node) && first?.type === 'NewExpression') {
        workerUrls.add(first);
      }
      const reference = urlReference(node);
      if (reference && (reference.specifier.startsWith('./') || reference.specifier.startsWith('../') || reference.specifier === '.' || reference.specifier === '..')) {
        references.push({ ...reference, node });
      }
    },
  }).visit(parsed.program);

  const targets: string[] = [];
  const edits: { start: number; end: number; text: string }[] = [];
  for (const { specifier, start, end, node } of references) {
    const target = posix.normalize(posix.join(posix.dirname(sourceFile), specifier));
    const where = `${sourceFile}: new URL("${specifier}", import.meta.url) points at ${target}`;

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
    targets.push(target);

    if (workerUrls.has(node)) {
      if (/\.(tsx?|jsx)$/.test(specifier)) {
        edits.push({ start, end, text: JSON.stringify(specifier.replace(/\.(tsx?|jsx)$/, '.js')) });
      }
    } else if (/\.(tsx?|jsx|[mc]?js)$/.test(target)) {
      throw new Error(`${where}, which the build compiles: a plain new URL gets the file as it is. To run it as a worker, pass the new URL straight to new Worker(…) or new SharedWorker(…)`);
    }
  }

  let result = code;
  for (const edit of edits.toSorted((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return { code: result, targets };
}

/**
 * The fixed text a computed import path starts with: the first part of a
 * template (`./locales/${name}`) or the leftmost string of a + chain
 * ('./locales/' + name). Null when it starts with something computed.
 */
function fixedPrefix(node: Expression): string | null {
  if (node.type === 'TemplateLiteral') return node.quasis[0]?.value.cooked ?? null;
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    return fixedPrefix(node.left);
  }
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  return null;
}

/**
 * Fail on an import() of a computed path inside the package (one that starts
 * with ./ or ../): the build cannot tell which files it loads. Checked on the
 * source, before esbuild: esbuild turns such a path (`./locales/${name}.js`)
 * into a glob and bundles every match into the importing file, which
 * file-by-file output must not do.
 *
 * A path computed from the start (`import(loaderUrl)`) names no package file
 * the build could see, like fs.readFile(path), and is left alone.
 */
export function checkDynamicImports(source: string, sourceFile: string): void {
  const lang = sourceFile.endsWith('.tsx') ? 'tsx' : sourceFile.endsWith('.ts') ? 'ts' : sourceFile.endsWith('.jsx') ? 'jsx' : 'js';
  const parsed = parseSync(sourceFile, source, { lang, sourceType: 'module' });
  if (parsed.errors.length > 0) {
    throw new Error(`${sourceFile}: could not parse: ${parsed.errors.map((error) => error.message).join('; ')}`);
  }
  const computed: string[] = [];
  new Visitor({
    ImportExpression(node) {
      const path = node.source;
      const isLiteral =
        (path.type === 'Literal' && typeof path.value === 'string') ||
        (path.type === 'TemplateLiteral' && path.expressions.length === 0);
      if (isLiteral) return;
      const prefix = fixedPrefix(path);
      if (prefix != null && (prefix.startsWith('./') || prefix.startsWith('../'))) {
        computed.push(source.slice(node.start, node.end));
      }
    },
  }).visit(parsed.program);
  if (computed.length > 0) {
    throw new Error(`${sourceFile}: ${computed.join(', ')} imports a computed path inside the package, which the build cannot follow (import each file with a literal path)`);
  }
}
