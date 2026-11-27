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
 * the only such reference a build can see. In compiled JavaScript, check
 * that every relative one points at a file that ends up in the output.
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
  buildFiles: ReadonlySet<string>,
): Promise<string> {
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

  const edits: { start: number; end: number; text: string }[] = [];
  for (const { specifier, start, end, node } of references) {
    const target = posix.normalize(posix.join(posix.dirname(sourceFile), specifier));
    const where = `${sourceFile}: new URL("${specifier}", import.meta.url) points at ${target}`;

    let isDirectory: boolean;
    try {
      isDirectory = (await stat(join(packageDir, target))).isDirectory();
    } catch {
      throw new Error(`${where}, which does not exist`);
    }
    if (isDirectory) continue;

    if (!buildFiles.has(target)) {
      throw new Error(`${where}, which is not part of the build (check the "files" field in package.json)`);
    }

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
  return result;
}
