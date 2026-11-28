// node scratch-load-probe.mjs  -> what plain Node (through node-hooks-worker) answers
// for resolve/load of a .ts, .tsx, .jsx, .mts and .cts file in scratch-load/.
import { startHooksWorker } from '../../packages/node-hooks-worker/src/index.ts';
import { pathToFileURL } from 'node:url';
const w = await startHooksWorker({ kind: 'none' });
const out = {};
for (const f of ['a.ts', 'b.tsx', 'c.jsx', 'd.mts', 'e.cts']) {
  const url = pathToFileURL(import.meta.dirname + '/scratch-load/' + f).href;
  out[f] = { resolve: await w.resolve('./scratch-load/' + f, pathToFileURL(import.meta.dirname + '/').href, {}), load: await w.load(url, {}) };
}
console.log(JSON.stringify(out));
await w.close();
