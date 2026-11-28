// Build every case with dral-build (esbuild today) and with the oxc prototype,
// then snapshot both at runtime and write normalized diffs.
//
//   <node26> run-all.mjs
//
// work/<case>/input        the package
// work/<case>/esbuild      dral-build output
// work/<case>/oxc          same, with compiled files replaced by compile-oxc.mjs
// work/<case>/diff/*.txt   per-file normalized output, both sides
import { readFile, writeFile, mkdir, rm, cp, readdir } from 'node:fs/promises';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, relative, posix } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parse as parseToml } from 'smol-toml';
import * as esbuild from 'esbuild';
import { compileOxc, nodeTarget, outputNameFor, optionsFromTsconfig } from './compile-oxc.mjs';
import { probes } from './probes.mjs';
import { build } from '../../packages/dral-build/src/index.ts';

const here = import.meta.dirname;
const work = join(here, process.env.WORK ?? 'work');
const repoBuild = join(here, '../../packages/dral-build');
const only = process.argv[2];

await rm(work, { recursive: true, force: true });

/** @type {{name: string, files?: Record<string,string>, copyFrom?: string, expected?: Record<string,string>}[]} */
const cases = [];
for (const fixture of readdirSync(join(repoBuild, 'test-fixtures'))) {
  if (!existsSync(join(repoBuild, 'test-fixtures', fixture, 'input'))) continue;
  cases.push({ name: `fixture-${fixture}`, copyFrom: join(repoBuild, 'test-fixtures', fixture, 'input') });
}
for (const file of readdirSync(join(repoBuild, 'tests/toml')).sort()) {
  const parsed = parseToml(readFileSync(join(repoBuild, 'tests/toml', file), 'utf-8'));
  parsed.tests.forEach((test, i) => {
    if (test.throws) return;
    cases.push({ name: `toml-${file.replace('.toml', '')}-${i}`, files: test.input, expected: test.output, title: test.name });
  });
}
for (const [name, files] of Object.entries(probes)) cases.push({ name: `probe-${name}`, files });

const compilable = (f) => /\.(tsx?|jsx|[mc]?js)$/.test(f) && !f.endsWith('.d.ts');

async function walk(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'node_modules') out.push(...(await walk(full, base))); }
    else out.push(relative(base, full));
  }
  return out;
}

const normalize = (code) => {
  try {
    // same printer for both sides: removes quote/indent/blank-line noise
    return esbuild.transformSync(code.replace(/^#!.*\n/, ''), { loader: 'js', format: 'esm', legalComments: 'none' }).code;
  } catch (e) {
    return `UNPARSEABLE: ${e.message.split('\n')[0]}\n${code}`;
  }
};

const summary = [];
for (const c of cases) {
  if (only && !c.name.includes(only)) continue;
  const dir = join(work, c.name);
  const input = join(dir, 'input');
  await mkdir(input, { recursive: true });
  if (c.copyFrom) await cp(c.copyFrom, input, { recursive: true });
  else for (const [f, content] of Object.entries(c.files)) { await mkdir(dirname(join(input, f)), { recursive: true }); await writeFile(join(input, f), content); }
  const packageJson = JSON.parse(await readFile(join(input, 'package.json'), 'utf-8'));
  const target = nodeTarget(packageJson);

  // --- esbuild (dral-build as it is)
  const esbOut = join(dir, 'esbuild');
  let esbError = null;
  const t0 = performance.now();
  try { await build({ packageDir: input, outDir: esbOut }); } catch (e) { esbError = e.message.split('\n')[0]; }
  const esbMs = performance.now() - t0;

  // --- oxc prototype: compile the files dral-build compiled (or every source file if it failed)
  const oxcOut = join(dir, 'oxc');
  if (!esbError) await cp(esbOut, oxcOut, { recursive: true });
  const sources = (await walk(input)).filter((f) => compilable(f) && !f.startsWith('loaders/'))
    .filter((f) => esbError || existsSync(join(esbOut, outputNameFor(f) + '.map')));
  const files = [];
  for (const file of sources) {
    let transformOptions = {};
    if (process.env.OXC_TSCONFIG) {
      const tsconfig = existsSync(join(input, 'tsconfig.json')) ? JSON.parse(await readFile(join(input, 'tsconfig.json'), 'utf-8')) : {};
      transformOptions = optionsFromTsconfig(tsconfig.compilerOptions);
    }
    const r = await compileOxc({ filePath: file, packageDir: input, target, transformOptions });
    await mkdir(dirname(join(oxcOut, r.outputName)), { recursive: true });
    await writeFile(join(oxcOut, r.outputName), r.code);
    await writeFile(join(oxcOut, r.outputName + '.map'), JSON.stringify(r.map));
    const esbCode = esbError ? '' : await readFile(join(esbOut, r.outputName), 'utf-8').catch(() => '');
    const a = normalize(esbCode), b = normalize(r.code);
    await mkdir(join(dir, 'diff'), { recursive: true });
    const tag = r.outputName.replaceAll('/', '__');
    await writeFile(join(dir, 'diff', tag + '.esbuild.js'), a);
    await writeFile(join(dir, 'diff', tag + '.oxc.js'), b);
    files.push({ file, out: r.outputName, sameNormalized: a === b, oxcErrors: r.errors, helpers: Object.keys(r.helpersUsed), specifiers: r.specifiers });
  }

  // --- runtime snapshots
  const snap = (cwd) => {
    if (!existsSync(cwd)) return null;
    try {
      return JSON.parse(execFileSync(process.execPath, [join(here, 'snapshot.mjs'), ...files.map((f) => f.out)], { cwd, timeout: 20000, encoding: 'utf-8' }));
    } catch (e) { return { crashed: String(e.message).split('\n')[0] }; }
  };
  const esbSnap = esbError ? null : snap(esbOut);
  const oxcSnap = snap(oxcOut);
  await writeFile(join(dir, 'snapshots.json'), JSON.stringify({ esbuild: esbSnap, oxc: oxcSnap }, null, 2));
  summary.push({
    case: c.name,
    esbError,
    esbMs: Math.round(esbMs),
    files: files.length,
    normalizedSame: files.filter((f) => f.sameNormalized).length,
    runtimeSame: JSON.stringify(esbSnap) === JSON.stringify(oxcSnap),
    oxcErrors: files.flatMap((f) => f.oxcErrors.map((e) => `${f.file}: ${e}`)),
    helpers: [...new Set(files.flatMap((f) => f.helpers))],
    differing: files.filter((f) => !f.sameNormalized).map((f) => f.out),
  });
}
await writeFile(join(here, (process.env.WORK ?? 'work') + '-summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary));
process.exit(0);
