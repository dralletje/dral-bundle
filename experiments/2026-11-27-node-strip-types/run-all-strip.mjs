// Build every fixture / toml case with dral-build (esbuild, today) and with the
// strip prototype, then compare what the outputs do at runtime.
//
//   node run-all-strip.mjs [filter]      (Node 24 or 26)
//
// work-<version>/<case>/input      the package
// work-<version>/<case>/esbuild    dral-build output
// work-<version>/<case>/strip      dral-build output with compiled files replaced by compile-strip.mjs
import { readFile, writeFile, mkdir, rm, cp, readdir } from 'node:fs/promises';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parse as parseToml } from 'smol-toml';
import * as esbuild from 'esbuild';
import { compileStrip, outputNameFor } from './compile-strip.mjs';
import { compileWithHooks, startWorkers } from './pipeline-strip.mjs';
import { build } from '../../packages/dral-build/src/index.ts';

const here = import.meta.dirname;
const tag = process.env.JSX_LOADER ? '-jsxloader' : process.env.EXTRA || process.env.PROBES ? '-extra' : '';
const work = join(here, `work-${process.version}${tag}`);
const repoBuild = join(here, '../../packages/dral-build');
const prev = join(here, '../2026-11-27-oxc-transform-vs-esbuild'); // the earlier experiment: probes.mjs, snapshot.mjs
const only = process.argv[2];
await rm(work, { recursive: true, force: true });

const cases = [];
for (const fixture of readdirSync(join(repoBuild, 'test-fixtures'))) {
  if (!existsSync(join(repoBuild, 'test-fixtures', fixture, 'input'))) continue;
  cases.push({ name: `fixture-${fixture}`, copyFrom: join(repoBuild, 'test-fixtures', fixture, 'input') });
}
for (const file of readdirSync(join(repoBuild, 'tests/toml')).sort()) {
  const parsed = parseToml(readFileSync(join(repoBuild, 'tests/toml', file), 'utf-8'));
  parsed.tests.forEach((test, i) => {
    if (test.throws) return;
    cases.push({ name: `toml-${file.replace('.toml', '')}-${i}`, files: test.input });
  });
}
if (process.env.PROBES) {
  const { probes } = await import(join(prev, 'probes.mjs'));
  for (const [name, files] of Object.entries(probes)) cases.push({ name: `probe-${name}`, files });
}

if (process.env.EXTRA) {
  const { extra } = await import('./extra-cases.mjs');
  for (const [name, files] of Object.entries(extra)) cases.push({ name: `extra-${name}`, files });
}

const compilable = (f) => /\.([mc]?tsx?|jsx|[mc]?js)$/.test(f) && !/\.d\.[mc]?ts$/.test(f);

async function walk(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'node_modules') out.push(...(await walk(full, base))); }
    else out.push(relative(base, full));
  }
  return out;
}

/** The specifiers dral-build's rewritePathsPlugin collects for one file, and the time esbuild takes. */
async function esbuildOne(packageDir, filePath) {
  const specifiers = [];
  const t = performance.now();
  try {
    await esbuild.build({
      entryPoints: [join(packageDir, filePath)], absWorkingDir: packageDir, bundle: true, write: false,
      format: 'esm', target: 'esnext', jsx: 'automatic', sourcemap: 'external', outfile: join(packageDir, '__o', filePath + '.js'),
      logLevel: 'silent',
      plugins: [{ name: 'collect', setup(b) {
        b.onResolve({ filter: /.*/ }, (args) => {
          if (args.kind === 'entry-point') return;
          specifiers.push(args.path);
          return { path: args.path, external: true };
        });
      } }],
    });
  } catch (e) { return { specifiers, ms: performance.now() - t, error: e.message.split('\n')[0] }; }
  return { specifiers, ms: performance.now() - t };
}

/** Every changed character is whitespace now (strip only blanks things out). */
function onlyBlanked(original, stripped) {
  if (original.length !== stripped.length) return { sameLength: false };
  let nonBlank = 0, lineBreaksChanged = 0;
  for (let i = 0; i < original.length; i++) {
    if (original[i] === stripped[i]) continue;
    if (original[i] === '\n' || stripped[i] === '\n') lineBreaksChanged++;
    if (!/\s/.test(stripped[i])) nonBlank++;
  }
  return { sameLength: true, nonBlankChanges: nonBlank, lineBreaksChanged };
}

const summary = [];
for (const c of cases) {
  if (only && !new RegExp(only).test(c.name)) continue;
  const dir = join(work, c.name);
  const input = join(dir, 'input');
  await mkdir(input, { recursive: true });
  if (c.copyFrom) await cp(c.copyFrom, input, { recursive: true });
  else for (const [f, content] of Object.entries(c.files)) { await mkdir(dirname(join(input, f)), { recursive: true }); await writeFile(join(input, f), content); }
  const hasJsx = (await walk(input)).some((f) => /\.(tsx|jsx)$/.test(f));
  if (process.env.JSX_LOADER && !hasJsx) continue;
  if (process.env.JSX_LOADER) {
    // the package brings its JSX loader, as node --import would apply it
    if (existsSync(join(input, 'node.config.json'))) throw new Error(`${c.name} has a node.config.json already`);
    await mkdir(join(input, 'loaders'), { recursive: true });
    await cp(join(here, 'loaders/jsx.mjs'), join(input, 'loaders/jsx.mjs'));
    await writeFile(join(input, 'node.config.json'), JSON.stringify({ nodeOptions: { import: ['./loaders/jsx.mjs'] } }));
  }
  const packageJson = JSON.parse(await readFile(join(input, 'package.json'), 'utf-8'));

  const esbOut = join(dir, 'esbuild');
  let esbError = null;
  try { await build({ packageDir: input, outDir: esbOut }); } catch (e) { esbError = e.message.split('\n')[0]; }

  const stripOut = join(dir, 'strip');
  if (!esbError) await cp(esbOut, stripOut, { recursive: true });
  else await mkdir(stripOut, { recursive: true });
  // the files dral-build compiled (they have a .map), or every source file if it failed
  const sources = (await walk(input)).filter((f) => compilable(f) && !f.startsWith('loaders/'))
    .filter((f) => esbError || existsSync(join(esbOut, outputNameFor(f) + '.map')));

  const reachedOnlyByStrip = [];
  const tw = performance.now();
  const workers = await startWorkers(input, packageJson);
  const workersMs = performance.now() - tw;
  const files = [];
  for (const file of sources) {
    const esb = await esbuildOne(input, file);
    const t = performance.now();
    let r, stripError = null;
    try { r = await compileWithHooks({ filePath: file, packageDir: input, outDir: stripOut, workers }); }
    catch (e) {
      stripError = `${e.code ?? e.name}: ${e.message.split('\n')[0]}`;
      // no output for it: leave no esbuild copy behind either
      await rm(join(stripOut, outputNameFor(file)), { force: true });
      await rm(join(stripOut, outputNameFor(file) + '.map'), { force: true });
    }
    const stripMs = performance.now() - t;
    const row = { file, esbuildMs: esb.ms, stripMs, esbuildSpecifiers: esb.specifiers, stripError };
    if (r) {
      const original = await readFile(join(input, file), 'utf-8');
      const { stripTypeScriptTypes } = await import('node:module');
      const strippedOnly = /\.[mc]?ts$/.test(file) ? stripTypeScriptTypes(original, { mode: 'strip' }) : original;
      Object.assign(row, {
        out: r.outputName,
        stripSpecifiers: r.specifiers,
        sameSpecifiers: JSON.stringify([...new Set(esb.specifiers)].sort()) === JSON.stringify([...new Set(r.specifiers)].sort()),
        format: r.format, fromLoader: r.fromLoader, loaderMap: r.loaderMap, emitted: r.emitted,
        blank: onlyBlanked(original, strippedOnly),
        outputSameLength: r.code?.length === original.length,
        timings: r.timings,
      });
    }
    files.push(row);
  }

  // Files strip-reach would add: relative specifiers esbuild dropped (type-only imports kept by strip)
  const extraReached = files.flatMap((f) => (f.stripSpecifiers ?? []).filter((s) => !f.esbuildSpecifiers.includes(s)).map((s) => `${f.file} -> ${s}`));
  // ...and follow every relative specifier the strip side has (its own reach), compiling what is missing
  const strippedFiles = new Set(files.filter((f) => f.out).map((f) => f.file));
  let pending = files.flatMap((f) => (f.stripSpecifiers ?? []).map((s) => [f.file, s]));
  while (pending.length) {
    const next = [];
    for (const [from, spec] of pending) {
      if (!spec.startsWith('.')) continue;
      const target = relative(input, join(input, dirname(from), spec));
      if (!compilable(target) || !existsSync(join(input, target)) || strippedFiles.has(target)) continue;
      strippedFiles.add(target);
      try {
        const r = await compileWithHooks({ filePath: target, packageDir: input, outDir: stripOut, workers });
        next.push(...r.specifiers.map((s) => [target, s]));
        reachedOnlyByStrip.push(target);
      } catch (e) { reachedOnlyByStrip.push(`${target} (${e.code ?? e.message})`); }
    }
    pending = next;
  }

  await workers.close();
  const outs = files.filter((f) => f.out).map((f) => f.out);
  const snap = (cwd) => {
    try { return JSON.parse(execFileSync(process.execPath, [join(prev, 'snapshot.mjs'), ...outs], { cwd, timeout: 20000, encoding: 'utf-8' }).replaceAll(cwd, '<out>')); }
    catch (e) { return { crashed: String(e.message).split('\n')[0] }; }
  };
  const esbSnap = esbError ? null : snap(esbOut);
  const stripSnap = snap(stripOut);
  await writeFile(join(dir, 'snapshots.json'), JSON.stringify({ esbuild: esbSnap, strip: stripSnap }, null, 2));
  const importErrors = Object.entries(stripSnap ?? {}).filter(([, v]) => v?.importError).map(([k, v]) => `${k}: ${v.importError}`);
  summary.push({
    case: c.name,
    esbError,
    files: files.length,
    stripErrors: files.filter((f) => f.stripError).map((f) => `${f.file}: ${f.stripError}`),
    runtimeSame: JSON.stringify(esbSnap) === JSON.stringify(stripSnap),
    stripImportErrors: importErrors,
    specifiersDiffer: files.filter((f) => f.stripSpecifiers && !f.sameSpecifiers).map((f) => ({ file: f.file, esbuild: f.esbuildSpecifiers, strip: f.stripSpecifiers })),
    extraReached,
    reachedOnlyByStrip,
    blankingOk: files.every((f) => !f.blank || (f.blank.sameLength && f.blank.nonBlankChanges === 0 && f.blank.lineBreaksChanged === 0)),
    outputsSameLength: files.filter((f) => f.outputSameLength).length,
    workersMs,
    esbuildMs: files.reduce((a, f) => a + f.esbuildMs, 0),
    stripMs: files.reduce((a, f) => a + f.stripMs, 0),
    fileRows: files,
  });
}
await writeFile(join(here, `summary-${process.version}${tag}.json`), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary.map(({ fileRows, ...rest }) => rest)));
process.exit(0);
