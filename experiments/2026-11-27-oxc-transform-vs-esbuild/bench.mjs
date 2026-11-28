// <node26> bench.mjs <esbuild|esbuild-fixed|oxc>
// Compiles every source file the work/ cases compile, sequentially and in
// parallel (Promise.all, as dral-build does per wave). Cold = first pass in a
// fresh process, including importing the tool; warm = median of 10 later passes.
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const which = process.argv[2];
const tImport0 = performance.now();
const { compileOxc, nodeTarget } = await import('./compile-oxc.mjs');
const { compileEsbuildFixed } = which === 'oxc' ? {} : await import('./compile-esbuild-fixed.mjs');
const esbuild = which === 'oxc' ? null : await import('esbuild');
const tImport = performance.now() - tImport0;

const work = join(import.meta.dirname, 'work');
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(join(d, e.name))) : [join(d, e.name)]));
const jobs = [];
for (const c of readdirSync(work)) {
  if (c.includes('loader') || c.includes('node-config')) continue;
  const input = join(work, c, 'input');
  const pkg = JSON.parse(readFileSync(join(input, 'package.json'), 'utf-8'));
  for (const file of walk(input).map((f) => relative(input, f))) {
    if (!/\.(tsx?|jsx|[mc]?js)$/.test(file) || file.endsWith('.d.ts') || file.startsWith('loaders/')) continue;
    if (!existsSync(join(work, c, 'esbuild', file.replace(/\.tsx?$|\.jsx$/, '.js') + '.map'))) continue;
    jobs.push({ filePath: file, packageDir: input, target: nodeTarget(pkg) });
  }
}

const plainEsbuild = (job) => esbuild.build({
  entryPoints: [join(job.packageDir, job.filePath)], absWorkingDir: job.packageDir, bundle: true, write: false, format: 'esm', target: job.target,
  jsx: 'automatic', sourcemap: 'external', outfile: join(job.packageDir, '__out', job.filePath + '.js'),
  plugins: [{ name: 'ext', setup(b) { b.onResolve({ filter: /.*/ }, (a) => (a.kind === 'entry-point' ? undefined : { path: a.path, external: true })); } }],
});
const run = which === 'oxc' ? compileOxc : which === 'esbuild-fixed' ? compileEsbuildFixed : plainEsbuild;

const pass = async (parallel) => {
  const t = performance.now();
  if (parallel) await Promise.all(jobs.map(run));
  else for (const job of jobs) await run(job);
  return performance.now() - t;
};
const median = (xs) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)];

const coldSequential = await pass(false);
const warmSeq = [], warmPar = [];
for (let i = 0; i < 10; i++) { warmSeq.push(await pass(false)); warmPar.push(await pass(true)); }
console.log(JSON.stringify({ which, files: jobs.length, importMs: +tImport.toFixed(1), coldSequentialMs: +coldSequential.toFixed(1), warmSequentialMs: +median(warmSeq).toFixed(1), warmParallelMs: +median(warmPar).toFixed(1), warmPerFileMs: +(median(warmSeq) / jobs.length).toFixed(2) }));
process.exit(0);
