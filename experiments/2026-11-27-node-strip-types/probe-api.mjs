// node probe-api.mjs  -> JSON: what module.stripTypeScriptTypes does, per syntax.
// Run on Node 24 and Node 26. Warnings are captured from process 'warning'.
import * as mod from 'node:module';
import { cases } from './cases.mjs';

const warnings = [];
process.on('warning', (w) => warnings.push(`${w.name}: ${w.message}`));
// Warnings are emitted on next tick
const tick = () => new Promise((r) => setImmediate(r));

const out = { node: process.version, exists: typeof mod.stripTypeScriptTypes === 'function', features: process.features?.typescript };
if (!out.exists) { console.log(JSON.stringify(out)); process.exit(0); }
const strip = mod.stripTypeScriptTypes;

out.firstCall = strip('const a: number = 1;');
await tick();
out.warningsAfterFirstCall = [...warnings];

function attempt(code, options) {
  try {
    return { ok: true, code: strip(code, options) };
  } catch (e) {
    return { ok: false, code: e.code, message: e.message.split('\n').slice(0, 3).join(' | ') };
  }
}

// Options behaviour
out.options = {
  defaultMode: attempt('enum E { A } const x: number = 1;'),
  transformEnum: attempt('enum E { A } const x: number = 1;', { mode: 'transform' }),
  stripWithSourceMap: attempt('const x: number = 1;', { mode: 'strip', sourceMap: true }),
  stripWithSourceUrl: attempt('const x: number = 1;', { mode: 'strip', sourceUrl: 'a.ts' }),
  transformSourceMap: attempt('enum E { A }\nconst x: number = 1;', { mode: 'transform', sourceMap: true, sourceUrl: 'a.ts' }),
  badMode: attempt('const x = 1;', { mode: 'nope' }),
};


out.cases = {};
for (const [name, code] of Object.entries(cases)) {
  const strip_ = attempt(code, { mode: 'strip' });
  const transform = attempt(code, { mode: 'transform' });
  const entry = { strip: strip_.ok ? { ok: true, code: strip_.code, sameLength: strip_.code.length === code.length } : strip_ };
  entry.transform = transform.ok ? { ok: true, code: transform.code } : transform;
  out.cases[name] = entry;
}
await tick();
out.allWarnings = warnings;
console.log(JSON.stringify(out));
