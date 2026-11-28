# Node's own type stripping as dral-build's only transform

## Question

After [../2026-11-27-oxc-transform-vs-esbuild](../2026-11-27-oxc-transform-vs-esbuild/), the user decided that dral-build's **only** built-in transform should be type stripping. JSX, syntax lowering, decorators and `accessor` would come from a loader that the package brings: Node `--import` hooks through `register()` or `registerHooks()`. dral-build already applies those hooks through node-hooks-worker. The output should be what Node itself would run.

The question: can dral-build do this with three pieces, and does esbuild still have any role?

- Node's `module.stripTypeScriptTypes(code, { mode: 'strip' })`;
- oxc-parser and magic-string, to rewrite specifiers (`./x.ts` → `./x.js`) and build maps;
- node-hooks-worker directly, for loaders.

Sub-questions:

1. What does the API do on Node 24 and 26, syntax by syntax? Does strip keep every position?
2. Do stripped outputs behave like dral-build's esbuild outputs on every fixture and toml case? How many break on type-only imports?
3. Is a source map needed for the strip step?
4. Can JSX work as a loader, and what does Node do with a `.tsx` or `.jsx` that has no loader?
5. Does an oxc-parser walk find the same import specifiers as dral-build's esbuild plugin?
6. Is anything left that needs esbuild?
7. How fast is it?

## Setup

- **Node 24.22.3** (the system `node`) and **Node 26.13.1** (the copy pnpm installs for dral-bundle, `node_modules/.pnpm/node@runtime+26.13.1/node_modules/node/bin/node`). Every main run was done on both.
- **Packages:** the experiment originally used the node_modules of the oxc experiment through a symlink. When moving it here, the oxc experiment's `package.json` and `package-lock.json` were copied in, with only the name changed. The versions are the same: `oxc-parser` 0.160.0, `magic-string` 1.4.5, `@jridgewell/remapping` 2.3.5, `@jridgewell/trace-mapping` 0.3.31, `esbuild` 0.28.2, `smol-toml` 1.9.1 and `react` 19.3.1. `oxc-transform` and `@oxc-project/runtime` come along but are not used here.
- **Imported from this repo:**
  - `../../packages/dral-build/src/index.ts` (`build`, the esbuild baseline), plus its `test-fixtures/` and `tests/toml/`;
  - `../../packages/node-hooks-worker/src/index.ts`;
  - `../../packages/package-loaders/src/index.ts`.
- **Taken from the oxc experiment:** `probes.mjs` (with `PROBES=1`) and `snapshot.mjs`, from `../2026-11-27-oxc-transform-vs-esbuild/`.
- **dral-build has changed since.** The runs were on 2026-11-27, about 23:05 to 23:15 UTC. The last commit before that is `4e09561`, when dral-build still compiled with esbuild. The working tree at the time was not recorded. `395655a` (@dral/bundle 3.0.0) then built this design into dral-build, and the fixtures and toml cases changed too.
- **What a re-run on a newer checkout compares:** strip against dral-build as it is then, no longer against esbuild.
- **To reproduce the numbers below:**
  1. Copy both experiment folders into a worktree at `4e09561`, under `experiments/`, with the same names.
  2. Run `pnpm install` there.
  3. Run `npm ci` in both folders.

## Method

Re-run from this folder, with `pnpm install` done at the repo root, once per Node version (24.22.3 and 26.13.1):

```sh
npm ci && node run-all-strip.mjs
```

The prototype:

- [compile-strip.mjs](compile-strip.mjs): one file.
  - `stripTypeScriptTypes` runs for `module-typescript` / `commonjs-typescript` only.
  - An oxc-parser walk of the stripped code rewrites specifiers with magic-string: imports, exports, `import()`, `require`, `import.meta.resolve` and `new Worker(new URL)`. It overwrites only the extension, so the rest of the string keeps its mapping.
  - The map is magic-string's alone. A loader's inline map is composed under it with remapping.
  - The one `ExperimentalWarning` is silenced.
- [pipeline-strip.mjs](pipeline-strip.mjs): the whole per-file step.
  1. Asks node-hooks-worker `hooked.load(url)`. The package's `--import` loaders come from package-loaders; plain Node answers when there are none.
  2. Acts on the `format`: strip, or walk only, or copy `json`/`wasm`, or fail with Node's error.
  3. A non-code import that the hooks load differently from plain Node (the `.txt` loader case) is emitted as `<file>.js`, and the import is pointed there without its `with` attribute.

The runs:

- [run-all-strip.mjs](run-all-strip.mjs) `[regex]`: the main run.
  - Builds every case with dral-build and with the strip pipeline into `work-<node version>[-extra|-jsxloader]/<case>/{input,esbuild,strip}`.
  - Follows relative specifiers that only strip keeps.
  - Snapshots both outputs in Node.
  - Writes `summary-<node version>[-extra|-jsxloader].json`.
  - Cases: every `test-fixtures/*/input` and every non-throwing toml test.
- Its variants:
  - `JSX_LOADER=1`: only cases with `.tsx`/`.jsx`, each given [loaders/jsx.mjs](loaders/jsx.mjs) through `node.config.json` `nodeOptions.import`. The loader uses `registerHooks` and esbuild's `transformSync`, with the automatic runtime and an inline map.
  - `EXTRA=1`: adds [extra-cases.mjs](extra-cases.mjs) (`.mts` / `.cts` / `.cjs` formats, type-only bindings without `type`).
  - `PROBES=1`: adds the oxc experiment's syntax probes.
- [probe-api.mjs](probe-api.mjs): what `stripTypeScriptTypes` does with each case in [cases.mjs](cases.mjs) (50 syntax snippets) in `strip` and `transform` modes, plus its options and warnings. Output: `probe-api-24.json` and `probe-api-26.json`.
- [probe-runtime-syntax.mjs](probe-runtime-syntax.mjs) `<probe-api-XX.json>`, for each case:
  - does the stripped output pass `node --check`?
  - does it run?
  - what happens when Node runs the original as a `.ts`?
  - It writes `work-syntax/`. The results of both versions are in `probe-runtime-syntax.json` (`n24`, `n26`).
- [sourcemap-check.mjs](sourcemap-check.mjs) `<workDir>`: the same position check as in the oxc experiment, for the `esbuild` and `strip` sides.
- [bench.mjs](bench.mjs): warm timings over the `work-<version>/` inputs, 20 rounds. It times `stripTypeScriptTypes` alone, `compileStrip`, esbuild.build as dral-build calls it, esbuild.transform, a hooks-worker `load()` round trip, and starting one worker.
- [scratch-load-probe.mjs](scratch-load-probe.mjs): what plain Node, through node-hooks-worker, answers for the hand-written files in `scratch-load/` (`.ts`, `.tsx`, `.jsx`, `.mts`, `.cts`).

What the kept result files are:

| File | What |
|---|---|
| `summary-v24.22.3.json`, `summary-v26.13.1.json` | Full runs, 46 cases each (5 fixtures, 41 toml), 83 compiled files |
| `summary-v24.22.3-jsxloader.json` | `JSX_LOADER=1`, the 5 cases with `.tsx`, Node 24 |
| `summary-v26.13.1-jsxloader.json` | `JSX_LOADER=1 PROBES=1` with a filter: only the 3 JSX probes (it overwrote an earlier full jsxloader run on 26) |
| `summary-v24.22.3-extra.json` | `EXTRA=1`, the 3 extra cases, Node 24 |
| `summary-v26.13.1-extra.json` | `PROBES=1` with a filter: only the decorator and `accessor` probes (the last of several filtered runs on 26) |
| `table-26.json` | Slim rows of an earlier full Node 26 run, saved before the last changes to run-all-strip.mjs. It shows 40 of 46 same at runtime, where the final run shows 45. The 6 that differ are the loader cases and two cases whose snapshots hold absolute paths, which suggests loaders and the `<out>` path normalisation were not in place yet (inferred, not recorded). Superseded by `summary-v26.13.1.json` |
| `probe-api-24.json`, `probe-api-26.json`, `probe-runtime-syntax.json` | Syntax probes |

- The outputs of `sourcemap-check.mjs`, `bench.mjs` and `scratch-load-probe.mjs` were not saved to files. Their numbers below come from the experiment's report.
- **Re-run when moving the experiment** (2026-11-28; quick, and independent of dral-build's version):
  - `probe-api.mjs` on Node 24.22.3 and 26.13.1 gave output identical to the kept `probe-api-24.json` and `probe-api-26.json`.
  - `scratch-load-probe.mjs` on 26.13.1 gave: `.ts` and `.mts` load as `module-typescript`, `.cts` as `commonjs-typescript`, and `.tsx` and `.jsx` fail with `ERR_UNKNOWN_FILE_EXTENSION`.
  - Nothing else was re-run.

## Results

**The API**

- **Availability:** it exists on both versions, with `process.features.typescript === 'strip'`.
- **Warning:** both print one `ExperimentalWarning: stripTypeScriptTypes is an experimental feature and might change at any time` per process.
- **Modes:**
  - Node 24 accepts `mode: 'strip'` (the default) and `'transform'`. Transform lowers enums and accepts `sourceMap`.
  - **Node 26 removed `'transform'`:** `ERR_INVALID_ARG_VALUE` "options.mode must be one of: 'strip'".
  - `sourceMap: true` in strip mode is `ERR_INVALID_ARG_VALUE` on both.
  - `sourceUrl` only appends `//# sourceURL=`.
- **Positions are kept:** on every fixture and toml file the stripped text has the same length, no line breaks changed, and every changed character is whitespace (`blankingOk` in the summaries).

**Syntax**, from `probe-api-*.json` and `probe-runtime-syntax.json`. Node 24 and 26 give identical results for strip and at runtime. Running the `.ts` directly in Node behaves like running the stripped output.

| Syntax | Strip | At runtime |
|---|---|---|
| annotations, interface/type, generics, `as`, `!`, `satisfies`, `declare` fields/functions/const, `declare enum` / `module` / `global` / `namespace`, types-only `namespace`, overloads, `abstract`, `override`, `this` param, predicates, instantiation expressions, `<T,>() =>`, `import type x = require()`, `using`, import attributes | ok | ok |
| shebang, `"use client"` | kept in place | ok |
| `enum`, `const enum` | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` | – |
| `namespace` with values, `import x = NS.y` | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` | – |
| parameter properties | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` | – |
| `import x = require()`, `export =` | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` | – |
| `<T>x` cast | `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` (use `as`) | – |
| JSX in a `.ts` | `ERR_INVALID_TYPESCRIPT_SYNTAX` | – |
| decorators (standard and legacy) | ok, left in place | **SyntaxError** "Invalid or unexpected token" |
| `accessor` | ok, left in place | **SyntaxError** "Unexpected identifier" |
| `export as namespace` | ok, left in place | **SyntaxError** "Unexpected token 'export'" |
| `import { X }` where X is only a type | ok, import kept | **SyntaxError** "does not provide an export named 'X'" |
| `import { type X }` alone | becomes `import {} from './a.js'` | ok, but the module now loads and its side effects run |

**Runtime comparison**, from `summary-v24.22.3.json` and `summary-v26.13.1.json`:

- **Without a loader:** the 5 cases with a `.tsx` fail to compile it with `ERR_UNKNOWN_FILE_EXTENSION`, as Node does (`stripErrors`): `fixture-basic`, `fixture-jsx`, `toml-declarations-imports-0`, `toml-import-meta-resolve-0`, `toml-new-url-6`.
- **What `runtimeSame` covers:** it compares only the files strip compiled. That is why 45 of 46 are `true`. The one `false` is `toml-declarations-imports-0`, whose `index.js` imports the `.tsx` that was not compiled.
- **The other 41 cases match**, the loader cases included: `fixture-import-loader` through `register()`, and `toml-node-config-0/1/4`.
- **With the JSX loader,** all 5 `.tsx` cases match on Node 24 (`summary-v24.22.3-jsxloader.json`). The experiment's report says the same for Node 26; that full run was later overwritten.
- **JSX probes** (`summary-v26.13.1-jsxloader.json`):
  - `jsx-variants` and `map-tsx-rewrite` match.
  - `mjs-and-jsx-js` differs because the esbuild side fails on an unrewritten `./view.jsx` import. strip rewrites it and works.
- **Type-only imports:** 0 of the 46 existing cases break; they already use `import type`. The breaks appear only in hand-made cases:
  - `extra-type-binding-without-type-keyword`: "does not provide an export named 'Config'";
  - the oxc experiment's `probe-type-only-elision`.
  - Node fails the same way on that source when running the `.ts` directly.
- `extra-inline-type-only-import`: strip reaches and runs `types.ts`, which esbuild dropped.
- `extra-formats-mts-cts-cjs`: strip compiles `.mts` and `.cts` (`reachedOnlyByStrip`), which dral-build did not.
- **Decorator and `accessor` probes** (`summary-v26.13.1-extra.json`): the strip output fails to import with a SyntaxError. For `decorators-standard` and `accessor`, the esbuild output fails the same way, which is why they count as "same".

**Source maps** (sourcemap-check, from the report):

- The strip map is magic-string's edits alone, with `sourcesContent` set to the TS source.
- Over 78 files: **370 of 370 probes are exact**. dral-build's esbuild maps got 4 of 289.
- 71 of 78 outputs have the same length as their source, because `.ts`→`.js` and `.mts`→`.mjs` keep the length.
- A loader's inline map composed underneath traced 51 exact, 5 same line, 4 unmapped. That is the quality of the loader's own map.

**Import discovery:** the oxc-parser walk finds the same specifiers as dral-build's esbuild plugin for all 78 + 16 files. Only esbuild's de-duplication differs.

**Timing** (`bench.mjs`, warm, 84 files, 20 rounds, sequential; from the report):

| Step | Node 24 | Node 26 |
|---|---|---|
| `stripTypeScriptTypes` alone | 5.4 ms | 4.8 ms |
| full `compileStrip` (strip, parse, walk, map) | 25.7 ms | 17.9 ms |
| esbuild.build as dral-build calls it | 133.7 ms | 132 ms |
| esbuild.transform | 46 ms | 45 ms |
| hooks worker `load()` round trips | ~20 ms | ~20 ms |
| starting one worker | 52 ms | 39 ms |

## Conclusions

- **Yes: dral-build can compile without esbuild.** The pipeline: node-hooks-worker `load()` answer, then `stripTypeScriptTypes` for TypeScript formats, then an oxc-parser walk with magic-string, then magic-string's map.
- **The format of the load answer decides everything:**
  - `module-typescript` / `commonjs-typescript`: strip.
  - `module` / `commonjs`: walk only.
  - `json` / `wasm`: copy.
  - an error: the build fails with Node's code.
- **esbuild has no role left** in compiling, and node-hooks-to-esbuild would become unused.
- **It also fixes dral-build bugs:**
  - `.cjs` was turned into ESM;
  - `.mts` / `.cts` were not compiled;
  - `./x.jsx` imports were not rewritten.
- **Source maps become exact.**
- **Things to handle:**
  - Node's `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` / `ERR_UNKNOWN_FILE_EXTENSION` should become build failures.
  - Decorators, `accessor` and `export as namespace` pass strip and only fail at runtime, so a build-time parse check of the output would be needed.
  - Type-only bindings without `type` break exactly as they do in Node, which fits "what Node would run".
  - Only the one ExperimentalWarning should be silenced.
  - `register()` is deprecated in Node 26 (DEP0205); `registerHooks()` is the way forward.
- **Outcome:** this design went into dral-build in `395655a` ("@dral/bundle 3.0.0: Node's own type stripping, ESM only, JSX loader").
- **Open, not tested here:**
  - A build-time syntax check of the output.
  - Hooks that resolve to another file, or to non-file URLs.
  - `.ts` under `node_modules`.
  - The `json` and `wasm` answers.
  - Wiring this into dral-build itself (reach set, `mapSpecifier`, declarations).
  - Compiling files in parallel.
