// node bench.mjs  -> warm timings over every .ts/.mts/.js source of the work cases
// (the inputs run-all-strip.mjs wrote), N rounds each:
//   strip:   compileStrip (stripTypeScriptTypes + oxc-parser walk + magic-string + map)
//   esbuild: esbuild.build per file as dral-build calls it (bundle, all external, sourcemap)
//   esbuild.transform: for reference (no plugin/resolve round-trips)
//   hooks:   one node-hooks-worker load() round trip per file (plain Node)
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import { stripTypeScriptTypes } from 'node:module';
import { compileStrip } from './compile-strip.mjs';
import { startHooksWorker } from '../../packages/node-hooks-worker/src/index.ts';

const work = join(import.meta.dirname, `work-${process.version}`);
const files = [];
for (const c of readdirSync(work)) {
  const input = join(work, c, 'input');
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (e.name === 'node_modules' || e.name === 'loaders' ? [] : walk(join(d, e.name))) : [join(d, e.name)]);
  for (const f of walk(input)) if (/\.(m?ts|m?js)$/.test(f) && !/\.d\.ts$/.test(f)) files.push({ packageDir: input, filePath: relative(input, f) });
}
const N = 20;
const time = async (fn) => { const t = performance.now(); for (let i = 0; i < N; i++) for (const f of files) await fn(f); return (performance.now() - t) / N; };

const plugin = { name: 'ext', setup(b) { b.onResolve({ filter: /.*/ }, (a) => a.kind === 'entry-point' ? undefined : { path: a.path, external: true }); } };
// warm up
for (const f of files) { await compileStrip(f); await esbuild.build({ entryPoints: [join(f.packageDir, f.filePath)], bundle: true, write: false, format: 'esm', sourcemap: 'external', outfile: '/x/o.js', plugins: [plugin], logLevel: 'silent' }).catch(() => {}); }

const stripOnly = await time((f) => { const src = readFileSync(join(f.packageDir, f.filePath), 'utf-8'); if (/ts$/.test(f.filePath)) stripTypeScriptTypes(src); });
const strip = await time((f) => compileStrip(f));
const esb = await time((f) => esbuild.build({ entryPoints: [join(f.packageDir, f.filePath)], absWorkingDir: f.packageDir, bundle: true, write: false, format: 'esm', target: 'esnext', jsx: 'automatic', sourcemap: 'external', outfile: join(f.packageDir, 'o', f.filePath + '.js'), plugins: [plugin], logLevel: 'silent' }).catch(() => {}));
const esbT = await time((f) => esbuild.transform(readFileSync(join(f.packageDir, f.filePath), 'utf-8'), { loader: 'ts', format: 'esm', sourcemap: 'external' }));
const w = await startHooksWorker({ kind: 'none' });
const hooks = await time((f) => w.load(pathToFileURL(join(f.packageDir, f.filePath)).href, {}));
const t0 = performance.now(); const w2 = await startHooksWorker({ kind: 'none' }); const workerStart = performance.now() - t0;
await w.close(); await w2.close();
const r = (x) => Math.round(x * 10) / 10;
console.log(JSON.stringify({ node: process.version, files: files.length, roundsAveraged: N, msPerRoundAllFiles: { stripTypeScriptTypesOnly: r(stripOnly), compileStrip: r(strip), esbuildBuild: r(esb), esbuildTransform: r(esbT), hooksWorkerLoad: r(hooks) }, hooksWorkerStartMs: r(workerStart) }));
process.exit(0);
