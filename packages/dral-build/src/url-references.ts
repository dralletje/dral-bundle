import * as acorn from 'acorn';
import * as walk from 'acorn-walk';
import { stat } from 'node:fs/promises';
import { join, posix } from 'node:path';

/**
 * The literal string of a `new URL("<literal>", import.meta.url)`, with its
 * place in the code, or null for any other expression.
 */
function urlReference(node: any): { specifier: string; start: number; end: number } | null {
  if (node.callee.type !== 'Identifier' || node.callee.name !== 'URL') return null;
  const [first, second] = node.arguments;
  if (first == null || second == null) return null;

  const isImportMetaUrl =
    second.type === 'MemberExpression' &&
    !second.computed &&
    second.property.type === 'Identifier' &&
    second.property.name === 'url' &&
    second.object.type === 'MetaProperty' &&
    second.object.meta.name === 'import' &&
    second.object.property.name === 'meta';
  if (!isImportMetaUrl) return null;

  if (first.type === 'Literal' && typeof first.value === 'string') {
    return { specifier: first.value, start: first.start, end: first.end };
  }
  if (first.type === 'TemplateLiteral' && first.expressions.length === 0) {
    return { specifier: first.quasis[0].value.cooked, start: first.start, end: first.end };
  }
  return null;
}

/**
 * `new URL("./x", import.meta.url)` is how code names a file next to it, and
 * the only such reference a build can see. In compiled JavaScript, check
 * that every relative one points at a file that ends up in the output, and
 * point the ones at TypeScript/JSX sources at their compiled .js (a worker,
 * say: Node does not strip types inside node_modules).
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
  const ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });

  const references: { specifier: string; start: number; end: number }[] = [];
  walk.simple(ast, {
    NewExpression(node) {
      const reference = urlReference(node);
      if (reference && (reference.specifier.startsWith('./') || reference.specifier.startsWith('../') || reference.specifier === '.' || reference.specifier === '..')) {
        references.push(reference);
      }
    },
  });

  const edits: { start: number; end: number; text: string }[] = [];
  for (const { specifier, start, end } of references) {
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

    if (/\.(tsx?|jsx)$/.test(specifier)) {
      edits.push({ start, end, text: JSON.stringify(specifier.replace(/\.(tsx?|jsx)$/, '.js')) });
    }
  }

  let result = code;
  for (const edit of edits.toSorted((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}
