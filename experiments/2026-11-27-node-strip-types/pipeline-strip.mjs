// The whole per-file step without esbuild: ask Node (through node-hooks-worker)
// what it would run for a file, then strip / walk / rewrite.
//
//   hooked.load(url)  -> { format, source }  (plain Node's answer when there are no loaders)
//     module-typescript / commonjs-typescript  -> stripTypeScriptTypes + rewrite
//     module / commonjs                        -> rewrite only (a loader already made JS)
//     json / wasm                              -> copy the file
//     error (ERR_UNKNOWN_FILE_EXTENSION, ...)  -> the build fails, as Node would
//   imports: hooked.resolve vs plain.resolve, as node-hooks-to-esbuild does
//     another file              -> point the import at it (not done here: no case needs it)
//     same non-code file, loaded differently by the hooks -> emit <file>.js, point the import at it
import { compileStrip } from './compile-strip.mjs';
import { startHooksWorker } from '../../packages/node-hooks-worker/src/index.ts';
import { packageImports } from '../../packages/package-loaders/src/index.ts';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname, relative, posix } from 'node:path';

const isCode = (url) => /\.[mc]?[jt]sx?$/.test(new URL(url).pathname);
const same = (a, b) => a.ok && b.ok && a.url === b.url && a.format === b.format && a.source === b.source;

/** Workers for a package: its --import loaders (node.config.json, scripts), and plain Node. */
export async function startWorkers(packageDir, packageJson) {
  const specifiers = await packageImports(packageDir, packageJson);
  const plain = await startHooksWorker({ kind: 'none' });
  const hooked = specifiers.length
    ? await startHooksWorker({ kind: 'import', specifiers, parentURL: pathToFileURL(packageDir + '/').href })
    : plain;
  return { hooked, plain, loaders: specifiers, close: async () => { await plain.close(); if (hooked !== plain) await hooked.close(); } };
}

/** A loader's inline map at the end of its source: cut it off, parse it. */
function takeInlineMap(source) {
  const m = source.match(/\n?\/\/# sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]+)\s*$/);
  if (!m) return { source };
  return { source: source.slice(0, m.index) + '\n', map: JSON.parse(Buffer.from(m[1], 'base64').toString('utf-8')) };
}

export class NodeRefuses extends Error {}

/**
 * @returns {{ kind: 'compiled'|'copied', outputName, code?, map?, specifiers, emitted, format, timings }}
 */
export async function compileWithHooks({ filePath, packageDir, outDir, workers }) {
  const { hooked, plain } = workers;
  const url = pathToFileURL(join(packageDir, filePath)).href;
  const t0 = performance.now();
  const answer = await hooked.load(url, {});
  const tLoad = performance.now() - t0;
  if (!answer.ok) {
    const error = new NodeRefuses(`${filePath}: ${answer.code ?? ''} ${answer.error}`);
    error.code = answer.code;
    throw error;
  }
  if (answer.format === 'json' || answer.format === 'wasm') return { kind: 'copied', format: answer.format, outputName: filePath, specifiers: [] };

  let source = answer.source ?? (await readFile(join(packageDir, filePath), 'utf-8')); // register() + commonjs may leave source null
  const fromLoader = answer.source != null && answer.source !== (await readFile(join(packageDir, filePath), 'utf-8'));
  const inline = takeInlineMap(source);
  source = inline.source;

  // first pass: the imports and their attributes (redirect must answer synchronously)
  const firstPass = await compileStrip({ filePath, packageDir, source, format: answer.format });
  const redirects = new Map();
  const emitted = [];
  for (const { specifier, attributes } of firstPass.imports) {
    const [hr, pr] = await Promise.all([hooked.resolve(specifier, url, attributes), plain.resolve(specifier, url, attributes)]);
    if (!hr.ok || !hr.url.startsWith('file:') || isCode(hr.url)) continue;
    if (hooked === plain || hr.url !== pr.url) continue;
    const [hl, pl] = await Promise.all([hooked.load(hr.url, attributes), plain.load(hr.url, attributes)]);
    if (!hl.ok || same(hl, pl)) continue;
    const target = relative(packageDir, fileURLToPath(hr.url)).split('\\').join('/');
    const moduleFile = target + '.js';
    const compiled = await compileStrip({ filePath: moduleFile, packageDir, source: hl.source, format: hl.format });
    await mkdir(dirname(join(outDir, moduleFile)), { recursive: true });
    await writeFile(join(outDir, moduleFile), compiled.code);
    emitted.push({ moduleFile, format: hl.format, plainAnswer: pl.ok ? pl.format : pl.code });
    redirects.set(specifier, { specifier: './' + posix.relative(posix.dirname(filePath), moduleFile), dropAttributes: true });
  }

  const r = redirects.size || inline.map
    ? await compileStrip({ filePath, packageDir, source, format: answer.format, inputMap: inline.map, redirect: (s) => redirects.get(s) })
    : firstPass;
  if (inline.map || fromLoader) {
    // the map names the file on disk, with its text, as dral-build does today
    r.map.sources = [posix.relative(posix.dirname(r.outputName), filePath)];
    r.map.sourcesContent = [await readFile(join(packageDir, filePath), 'utf-8')];
  }
  await mkdir(dirname(join(outDir, r.outputName)), { recursive: true });
  await writeFile(join(outDir, r.outputName), r.code);
  await writeFile(join(outDir, r.outputName + '.map'), JSON.stringify(r.map));
  return { kind: 'compiled', format: answer.format, fromLoader, loaderMap: !!inline.map, outputName: r.outputName, code: r.code, map: r.map, specifiers: r.specifiers, emitted, timings: { hooksLoad: tLoad, ...r.timings } };
}
