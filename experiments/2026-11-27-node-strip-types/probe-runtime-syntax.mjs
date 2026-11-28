// node probe-runtime-syntax.mjs <probe-api-XX.json>
// For each syntax case that strips ok: does the stripped output parse in this
// Node (node --check, as ESM)? And: running the original as a .ts file
// directly in this Node, what happens (same as strip, or different)?
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cases } from './cases.mjs';

const probe = JSON.parse(readFileSync(process.argv[2], 'utf-8'));
const dir = join(import.meta.dirname, 'work-syntax', process.version);
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
// targets for imports in the cases
writeFileSync(join(dir, 'a.ts'), 'export interface A {}\nexport const b = 1;\n');
writeFileSync(join(dir, 'types.ts'), 'export interface Config {}\n');
writeFileSync(join(dir, 'd.json'), '{"a":1}');
// what the build would write for them
writeFileSync(join(dir, 'a.js'), 'export const b = 1;\n');
writeFileSync(join(dir, 'types.js'), '\n');

const firstLine = (s) => s.split('\n').find((l) => /Error|error/.test(l))?.trim() ?? s.trim().split('\n')[0];
const rows = {};
let i = 0;
for (const [name, entry] of Object.entries(probe.cases)) {
  i++;
  const row = {};
  if (entry.strip.ok) {
    const f = join(dir, `stripped-${i}.mjs`);
    writeFileSync(f, entry.strip.code.replaceAll('./a.ts', './a.js').replaceAll('./types.ts', './types.js'));
    const check = spawnSync(process.execPath, ['--check', f], { encoding: 'utf-8' });
    row.strippedParses = check.status === 0 ? 'ok' : firstLine(check.stderr);
    const ran = spawnSync(process.execPath, [f], { encoding: 'utf-8' });
    row.strippedRuns = ran.status === 0 ? 'ok' : firstLine(ran.stderr);
  }
  // the original, run directly as .ts (imports './a.ts' resolve to the files above)
  const orig = join(dir, `orig-${i}.ts`);
  writeFileSync(orig, readCase(name));
  const run = spawnSync(process.execPath, [orig], { encoding: 'utf-8' });
  row.runAsTs = run.status === 0 ? 'ok' : firstLine(run.stderr);
  rows[name] = row;
}
console.log(JSON.stringify({ node: process.version, rows }));

function readCase(name) {
  // the probe json does not keep the source; re-import the table
  return cases[name];
}
