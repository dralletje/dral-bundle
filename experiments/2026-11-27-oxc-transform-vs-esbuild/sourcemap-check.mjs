// node sourcemap-check.mjs <workDir>
// For every compiled file of every case, both sides: take each word that
// occurs exactly once in the source and exactly once in the output, trace its
// output position through the .map, and compare with where it is in the source.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { TraceMap, originalPositionFor } from '@jridgewell/trace-mapping';

const work = process.argv[2];
const detail = process.argv[3]; // case name: print every probe

function positions(text) {
  const out = new Map();
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/[A-Za-z_$][\w$]{3,}/g)) {
      const list = out.get(m[0]) ?? [];
      list.push({ line: i + 1, column: m.index });
      out.set(m[0], list);
    }
  });
  return out;
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

const rows = [];
for (const c of readdirSync(work)) {
  for (const side of ['esbuild', 'esbuild-fixed', 'oxc']) {
    const dir = join(work, c, side);
    if (!existsSync(dir)) continue;
    for (const mapFile of walk(dir).filter((f) => f.endsWith('.js.map') || f.endsWith('.cjs.map') || f.endsWith('.mjs.map'))) {
      const outFile = mapFile.slice(0, -4);
      if (!existsSync(outFile)) continue;
      const raw = JSON.parse(readFileSync(mapFile, 'utf-8'));
      if (raw.sources.length !== 1) continue; // loader case: inlined text module
      const map = new TraceMap(raw);
      const source = raw.sourcesContent[0];
      const output = readFileSync(outFile, 'utf-8');
      const inSource = positions(source);
      const inOutput = positions(output);
      let exact = 0, sameLine = 0, offByOne = 0, wrong = 0, unmapped = 0;
      for (const [word, outs] of inOutput) {
        const srcs = inSource.get(word);
        if (outs.length !== 1 || srcs?.length !== 1) continue;
        const o = outs[0], s = srcs[0];
        const traced = originalPositionFor(map, { line: o.line, column: o.column });
        let verdict;
        if (traced.line == null) { unmapped++; verdict = 'unmapped'; }
        else if (traced.line === s.line && traced.column === s.column) { exact++; verdict = 'exact'; }
        else if (traced.line === s.line) { sameLine++; verdict = 'same line, other column'; }
        else if (traced.line === s.line - 1) { offByOne++; verdict = 'one line early'; }
        else { wrong++; verdict = 'wrong'; }
        if (detail && c === detail) console.error(`${side} ${relative(dir, outFile)} "${word}" out ${o.line}:${o.column} -> traced ${traced.line}:${traced.column}, source ${s.line}:${s.column}  ${verdict}`);
      }
      rows.push({ case: c, side, file: relative(dir, outFile), mappingsStart: raw.mappings.slice(0, 6), exact, sameLine, offByOne, wrong, unmapped });
    }
  }
}
const total = (side) => rows.filter((r) => r.side === side).reduce((a, r) => ({ files: a.files + 1, exact: a.exact + r.exact, sameLine: a.sameLine + r.sameLine, offByOne: a.offByOne + r.offByOne, wrong: a.wrong + r.wrong, unmapped: a.unmapped + r.unmapped, filesStartingWithSemicolon: a.filesStartingWithSemicolon + (r.mappingsStart.startsWith(';') ? 1 : 0) }), { files: 0, exact: 0, sameLine: 0, offByOne: 0, wrong: 0, unmapped: 0, filesStartingWithSemicolon: 0 });
console.log(JSON.stringify({ esbuild: total('esbuild'), esbuildFixed: total('esbuild-fixed'), oxc: total('oxc'), rows }));
