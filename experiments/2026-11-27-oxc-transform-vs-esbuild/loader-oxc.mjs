// Step 5: the import-loader fixture without esbuild.
//   <node26> loader-oxc.mjs
// Asks node-hooks-worker directly (hooked vs plain Node), emits what a loader
// turns into a module (greeting.txt) as its own file greeting.txt.js, and
// points the import at it without the `with` attribute.
import { startHooksWorker } from '../../packages/node-hooks-worker/src/index.ts';
import { parseSync, Visitor } from 'oxc-parser';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { readFile, writeFile, mkdir, rm, cp } from 'node:fs/promises';
import { join, dirname, relative, posix } from 'node:path';
import { execFileSync } from 'node:child_process';
import { compileOxc } from './compile-oxc.mjs';

const here = import.meta.dirname;
const fixture = join(here, '../../packages/dral-build/test-fixtures/import-loader/input');
const input = join(here, 'loader-work/input');
const out = join(here, 'loader-work/out');
await rm(join(here, 'loader-work'), { recursive: true, force: true });
await cp(fixture, input, { recursive: true });
await mkdir(out, { recursive: true });

const t0 = performance.now();
const [hooked, plain] = await Promise.all([
  startHooksWorker({ kind: 'import', specifiers: ['./loaders/register.ts'], parentURL: pathToFileURL(input + '/').href }),
  startHooksWorker({ kind: 'none' }),
]);
const tWorkers = performance.now() - t0;

const same = (a, b) => a.ok && b.ok && a.url === b.url && a.format === b.format && a.source === b.source;
const isCode = (url) => /\.[mc]?[jt]sx?$/.test(new URL(url).pathname);

async function compileWithHooks(filePath) {
  const url = pathToFileURL(join(input, filePath)).href;
  // (1) the source, through the hooks when they change it
  const [h, p] = await Promise.all([hooked.load(url, {}), plain.load(url, {})]);
  const source = !h.ok || same(h, p) || h.source == null ? undefined : h.source;

  // imports with attributes, asked about up front (redirect is synchronous)
  const original = source ?? (await readFile(join(input, filePath), 'utf-8'));
  const parsed = parseSync(filePath, original, { lang: 'ts', sourceType: 'module' });
  const imports = [];
  new Visitor({
    ImportDeclaration(node) {
      imports.push({ specifier: node.source.value, attributes: Object.fromEntries(node.attributes.map((a) => [a.key.name ?? a.key.value, a.value.value])) });
    },
  }).visit(parsed.program);

  const redirects = new Map();
  const emitted = [];
  for (const { specifier, attributes } of imports) {
    const [hr, pr] = await Promise.all([hooked.resolve(specifier, url, attributes), plain.resolve(specifier, url, attributes)]);
    if (!hr.ok || !hr.url.startsWith('file:') || isCode(hr.url)) continue;
    if (hr.url !== pr.url) continue; // (another file: compile that one instead — not in this fixture)
    const [hl, pl] = await Promise.all([hooked.load(hr.url, attributes), plain.load(hr.url, attributes)]);
    if (!hl.ok || same(hl, pl)) continue;
    // the hooks turn a non-code file into a module: emit it as <file>.js
    const target = relative(input, fileURLToPath(hr.url)).split('\\').join('/');
    const moduleFile = target + '.js';
    const compiled = await compileOxc({ filePath: moduleFile, packageDir: input, source: hl.source });
    await mkdir(dirname(join(out, moduleFile)), { recursive: true });
    await writeFile(join(out, moduleFile), compiled.code);
    await writeFile(join(out, moduleFile + '.map'), JSON.stringify(compiled.map));
    emitted.push({ moduleFile, format: hl.format, source: hl.source, plainAnswer: pl.ok ? pl.format : pl.error });
    redirects.set(specifier, { specifier: './' + posix.basename(moduleFile), dropAttributes: true });
  }

  const r = await compileOxc({ filePath, packageDir: input, source, redirect: (spec) => redirects.get(spec) });
  await mkdir(dirname(join(out, r.outputName)), { recursive: true });
  await writeFile(join(out, r.outputName), r.code);
  await writeFile(join(out, r.outputName + '.map'), JSON.stringify(r.map));
  return { file: r.outputName, code: r.code, emitted };
}

const t1 = performance.now();
const result = await compileWithHooks('src/index.ts');
const tCompile = performance.now() - t1;
await writeFile(join(out, 'package.json'), JSON.stringify({ name: 'loader-test-package', type: 'module', main: 'src/index.js' }));
await Promise.all([hooked.close(), plain.close()]);

// run it with plain Node (no loaders)
const ran = execFileSync(process.execPath, ['--input-type=module', '-e', `import { getGreeting } from ${JSON.stringify(pathToFileURL(join(out, 'src/index.js')).href)}; console.log(getGreeting())`], { encoding: 'utf-8' }).trim();
const emittedCode = await readFile(join(out, 'src/greeting.txt.js'), 'utf-8');
console.log(JSON.stringify({ indexJs: result.code, emitted: result.emitted, greetingTxtJs: emittedCode, ranWithPlainNode: ran, ms: { startWorkers: Math.round(tWorkers), compile: Math.round(tCompile) } }, null, 2));
process.exit(0);
