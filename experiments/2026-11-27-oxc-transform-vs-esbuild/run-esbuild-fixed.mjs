// For every case in work/: compile the files dral-build compiled with
// compile-esbuild-fixed.mjs into work/<case>/esbuild-fixed, and check the code
// is byte-identical to dral-build's (only the map should change).
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname, relative } from 'node:path';
import { compileEsbuildFixed } from './compile-esbuild-fixed.mjs';
import { nodeTarget } from './compile-oxc.mjs';

const work = join(import.meta.dirname, process.argv[2] ?? 'work');
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(join(d, e.name))) : [join(d, e.name)]));
const report = { identical: 0, different: [] };
for (const c of readdirSync(work)) {
  const input = join(work, c, 'input');
  const esb = join(work, c, 'esbuild');
  if (!existsSync(esb)) continue;
  const pkg = JSON.parse(readFileSync(join(input, 'package.json'), 'utf-8'));
  for (const file of walk(input).map((f) => relative(input, f))) {
    if (!/\.(tsx?|jsx|[mc]?js)$/.test(file) || file.endsWith('.d.ts') || file.startsWith('loaders/')) continue;
    const outName = file.replace(/\.tsx?$|\.jsx$/, '.js');
    if (!existsSync(join(esb, outName + '.map'))) continue;
    if (c.includes('loader') || c.includes('node-config')) continue; // loaders not wired here
    const r = await compileEsbuildFixed({ filePath: file, packageDir: input, target: nodeTarget(pkg) });
    const out = join(work, c, 'esbuild-fixed', r.outputName);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, r.code);
    await writeFile(out + '.map', JSON.stringify(r.map));
    const today = readFileSync(join(esb, outName), 'utf-8');
    if (today === r.code) report.identical++;
    else report.different.push(`${c}/${outName}`);
  }
}
console.log(JSON.stringify(report));
