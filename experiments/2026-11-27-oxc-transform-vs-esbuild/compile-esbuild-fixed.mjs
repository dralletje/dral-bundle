// The "keep esbuild" option: dral-build's esbuild call as it is, but the text
// edits after it (strip `// src/x.ts`, re-add shebang/directive, rewrite
// new Worker(new URL) and import.meta.resolve literals) go through
// magic-string, and the edit map is composed onto esbuild's map.
import * as esbuild from 'esbuild';
import { parseSync, Visitor } from 'oxc-parser';
import MagicString from 'magic-string';
import remapping from '@jridgewell/remapping';
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { outputNameFor } from './compile-oxc.mjs';

const isImportMeta = (n) => n?.type === 'MetaProperty' && n.meta.name === 'import' && n.property.name === 'meta';
const literal = (n) => (n?.type === 'Literal' && typeof n.value === 'string' ? n.value : n?.type === 'TemplateLiteral' && n.expressions.length === 0 ? n.quasis[0]?.value.cooked : undefined);

export async function compileEsbuildFixed({ filePath, packageDir, target = 'esnext', plugins = [] }) {
  const fullPath = join(packageDir, filePath);
  const outputName = outputNameFor(filePath);
  const raw = await readFile(fullPath, 'utf-8');
  const shebang = raw.match(/^#!.*\n/)?.[0];
  const directive = raw.match(/^(?:#!.*\n)?(?<d>['"]use (?:client|server)['"];?\s*\n)/)?.groups?.d;

  const result = await esbuild.build({
    entryPoints: [fullPath], absWorkingDir: packageDir, bundle: true, write: false, format: 'esm', target,
    jsx: 'automatic', sourcemap: 'external', outfile: join(packageDir, '__out', outputName),
    plugins: [...plugins, {
      name: 'externals',
      setup(build) {
        build.onResolve({ filter: /\.tsx?$/ }, (a) => (a.kind === 'entry-point' ? undefined : { path: a.path.replace(/\.tsx?$/, '.js'), external: true }));
        build.onResolve({ filter: /.*/ }, (a) => (a.kind === 'entry-point' ? undefined : { path: a.path, external: true }));
      },
    }],
  });
  const code = result.outputFiles.find((f) => !f.path.endsWith('.map')).text;
  const esbMap = JSON.parse(result.outputFiles.find((f) => f.path.endsWith('.map')).text);

  const s = new MagicString(code);
  // the same regex compile.ts uses, but as a removal of exactly the comment line
  const m = code.match(/^(?:#!.*\n\n?)?(?:['"]use (?:client|server)['"];?\s*\n)?(\/\/ .+\n)/);
  if (m) {
    const at = m[0].length - m[1].length;
    s.remove(at, at + m[1].length);
  }
  const needsDirective = directive && !/^(?:#!.*\n)?['"]use (?:client|server)['"]/.test(code);
  if (shebang && !code.startsWith('#!')) s.prepend(shebang + (needsDirective ? directive : ''));
  else if (needsDirective) {
    if (code.startsWith('#!')) s.appendLeft(code.indexOf('\n') + 1, directive);
    else s.prepend(directive);
  }

  const parsed = parseSync(outputName, code, { lang: 'js', sourceType: 'module' });
  const workerUrls = new Set();
  new Visitor({
    NewExpression(node) {
      const c = node.callee;
      const ctor = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed ? c.property.name : null;
      if ((ctor === 'Worker' || ctor === 'SharedWorker') && node.arguments[0]?.type === 'NewExpression') workerUrls.add(node.arguments[0]);
      if (c.type === 'Identifier' && c.name === 'URL' && workerUrls.has(node)) {
        const first = node.arguments[0];
        const spec = literal(first);
        if (spec && /^\.\.?\//.test(spec) && /\.(tsx?|jsx)$/.test(spec)) s.overwrite(first.start, first.end, JSON.stringify(spec.replace(/\.(tsx?|jsx)$/, '.js')));
      }
    },
    CallExpression(node) {
      const c = node.callee;
      if (c.type === 'MemberExpression' && !c.computed && c.property.name === 'resolve' && isImportMeta(c.object)) {
        const first = node.arguments[0];
        const spec = literal(first);
        if (spec && /^\.\.?\//.test(spec) && /\.tsx?$/.test(spec)) s.overwrite(first.start, first.end, JSON.stringify(spec.replace(/\.tsx?$/, '.js')));
      }
    },
  }).visit(parsed.program);

  const editMap = s.generateMap({ source: 'esbuild-output.js', hires: 'boundary' });
  const map = remapping([editMap, esbMap], () => null);
  map.sources = map.sources.map(() => posix.relative(posix.dirname(outputName), filePath));
  return { code: s.toString(), map: JSON.parse(JSON.stringify(map)), outputName };
}
