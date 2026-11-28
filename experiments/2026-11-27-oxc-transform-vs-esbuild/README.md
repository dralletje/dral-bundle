# oxc-transform vs esbuild for dral-build

## Question

dral-build compiled each package file with `esbuild.build({ bundle: true, write: false, format: 'esm', target, jsx: 'automatic', sourcemap: 'external' })`, every import external. esbuild stripped types and JSX, lowered syntax to the `engines.node` target, collected import specifiers through `onResolve`, wrote source maps and ran loader plugins (node-hooks-to-esbuild). After esbuild, dral-build edited the output text:

- it removed esbuild's leading `// src/x.ts` comment;
- it added the shebang and `"use client"` back;
- it rewrote `new URL(...)` and `import.meta.resolve(...)` literals.

The source maps did not reflect those edits.

Could dral-build drop esbuild and do this per file instead?

1. Load the source through the loader hooks (node-hooks-worker directly).
2. Run `oxc-transform`: strip TS/JSX, lower syntax, and produce a map.
3. Rewrite import specifiers with an oxc-parser walk and `magic-string`, composing the maps with `@jridgewell/remapping`.

The user leaned towards keeping esbuild but wanted to see the evidence. They also asked us to check two things:

- whether today's maps really are one line off;
- whether the `import-loader` fixture works without esbuild.

## Setup

- Node **26.13.1**: the copy pnpm installs for dral-bundle, `node_modules/.pnpm/node@runtime+26.13.1/node_modules/node/bin/node`. All scripts were run with it.
- Packages are pinned in `package-lock.json`:
  - `oxc-transform` 0.160.0, `oxc-parser` 0.160.0
  - `esbuild` 0.28.2
  - `magic-string` 1.4.5
  - `@jridgewell/remapping` 2.3.5, `@jridgewell/trace-mapping` 0.3.31
  - `smol-toml` 1.9.1
  - `react` 19.3.1 (so JSX outputs can run)
  - `@types/node` 26.6.11
  - `@oxc-project/runtime` 0.160.0, installed partway through. See `work-tsconfig-rt` below.
- dral-build is imported from this repo's source: `../../packages/dral-build/src/index.ts`, its `test-fixtures/` and its `tests/toml/`. node-hooks-worker comes from `../../packages/node-hooks-worker/src/index.ts`.
- **dral-build has changed since.** The runs were on 2026-11-27, about 22:37 to 22:41 UTC. The last commit before that is `4e09561` ("Get @dral/bundle ready to publish as 2.0.0"), when dral-build still compiled with esbuild. The working tree at the time was not recorded. `395655a` (@dral/bundle 3.0.0) then replaced esbuild with Node's type stripping, which is the outcome of this experiment and of [../2026-11-27-node-strip-types](../2026-11-27-node-strip-types/). The fixtures and toml cases changed as well.
- **What a re-run on a newer checkout gives:** the "esbuild" side is whatever dral-build does then, no longer esbuild.
- **To reproduce the numbers below:**
  1. Copy this folder into a worktree at `4e09561` (`git worktree add <dir> 4e09561`).
  2. Put the copy at `experiments/<same name>` so the `../../packages` paths line up.
  3. Run `pnpm install` there.

## Method

Re-run from this folder, with Node 26 on `PATH` and `pnpm install` done at the repo root:

```sh
npm ci && node run-all.mjs
```

Scripts:

- [compile-oxc.mjs](compile-oxc.mjs): the prototype.
  - Runs oxc-transform with a map: TS strip, JSX automatic, target from `engines.node` or `esnext`.
  - Makes one oxc-parser walk over the output and edits it with magic-string. The walk rewrites and collects specifiers (static, re-export, `import()`, `require`), rewrites `new Worker(new URL('./x.tsx'))` and rewrites `import.meta.resolve`.
  - Composes the maps with remapping.
  - `optionsFromTsconfig()` maps the tsconfig settings that esbuild reads by itself onto oxc options.
- [compile-esbuild-fixed.mjs](compile-esbuild-fixed.mjs): the "keep esbuild" option. It makes dral-build's esbuild call unchanged, applies the post-build text edits through magic-string, and remaps them onto esbuild's map.
- [run-all.mjs](run-all.mjs): the main run.
  - Builds every case with dral-build and with the oxc prototype into `work/<case>/{input,esbuild,oxc,diff}`.
  - Snapshots both outputs in Node with [snapshot.mjs](snapshot.mjs): exports, results of zero-argument calls, import errors.
  - Writes `work-summary.json`.
  - Cases: every `test-fixtures/*/input`, every non-throwing test in `tests/toml/*.toml`, and the extra syntax packages in [probes.mjs](probes.mjs).
  - `node run-all.mjs <filter>` runs only the cases whose name contains `<filter>`.
  - `WORK=<dir>` changes the output folder and summary name.
  - `OXC_TSCONFIG=1` passes the case's tsconfig through `optionsFromTsconfig()`.
- [run-esbuild-fixed.mjs](run-esbuild-fixed.mjs): `node run-esbuild-fixed.mjs [work]`. It compiles each case again with compile-esbuild-fixed.mjs into `work/<case>/esbuild-fixed` and checks the JS is byte-identical to dral-build's.
- [sourcemap-check.mjs](sourcemap-check.mjs): `node sourcemap-check.mjs work [case]`. It takes every word that occurs exactly once in both source and output, traces its output position through the `.map`, and classifies it: exact, same line, one line early, wrong, or unmapped.
- [loader-oxc.mjs](loader-oxc.mjs): the `import-loader` fixture without esbuild.
  - Asks node-hooks-worker (hooked and plain) about `greeting.txt`.
  - Emits it as `greeting.txt.js` and points the import there without `with { type: "text" }`.
  - Runs the result with plain Node.
  - Writes to `loader-work/`.
- [bench.mjs](bench.mjs): `node bench.mjs <esbuild|esbuild-fixed|oxc>`. Times every compiled file of `work/`: one cold sequential pass, then the median of 10 warm sequential passes and 10 warm parallel (`Promise.all`) passes.

The runs that produced the kept files, all on Node 26:

| File | Run |
|---|---|
| `summary.json` | An earlier full run of `run-all.mjs` with 64 cases, written before `WORK` was added and before three probes were added (`node20-decorators-accessor`, `node20-using`, `map-tsx-rewrite`). Superseded by `work-summary.json`. |
| `work-summary.json` | The final full run: 67 cases (5 fixtures, 41 toml, 21 probes). |
| `work-probes-summary.json` | `WORK=work-probes node run-all.mjs probe-` |
| `work-tsconfig-summary.json` | `WORK=work-tsconfig OXC_TSCONFIG=1 node run-all.mjs probe-` |
| `work-tsconfig-rt-summary.json` | The same with `@oxc-project/runtime` installed (`WORK=work-tsconfig-rt`) |

The outputs of `sourcemap-check.mjs`, `run-esbuild-fixed.mjs`, `loader-oxc.mjs` and `bench.mjs` were not saved to files. Their numbers below come from the experiment's report.

**Open:**

- The order of `npm install @oxc-project/runtime` relative to the final `work-summary.json` run was not recorded. That file shows `probe-node20-using` (helper `usingCtx`) as the same at runtime, so the runtime was probably installed by then.
- The snapshots in the summaries contain absolute paths under the old location, `/home/coder/experiments/oxc-transform-vs-esbuild/work/...`.

## Results

The `work-summary.json` columns are `normalizedSame` (outputs re-printed by esbuild, then compared) and `runtimeSame` (the snapshots are equal). 51 of 67 cases are the same at runtime. The 16 that differ fall into four groups.

**Not real differences.** The snapshot holds the absolute output path, which differs between the `esbuild/` and `oxc/` folders:

- `toml-import-meta-resolve-0` and `probe-map-tsx-rewrite`: the `import.meta.resolve` URLs differ only in the folder name.
- `toml-json-imports-0`: both sides fail with the same "needs an import attribute of type: json".
- `probe-mjs-and-jsx-js`: both sides fail with the same "Cannot find module .../view.jsx". Neither side rewrites a `./view.jsx` import, which is a dral-build bug that the prototype copied.

**Loader cases** (`fixture-import-loader`, `toml-node-config-0/1/4`). run-all.mjs does not wire loaders into the oxc side, so oxc output imports `greeting.txt` directly. loader-oxc.mjs covers this.

**Syntax probes.** These are the rows the table below marks as a semantic difference or unsupported.

Syntax and features: "same" means the outputs behaved the same in Node 26.

| Feature | esbuild today | oxc pipeline |
|---|---|---|
| Type stripping, type-only imports, unused import removal, `satisfies`, `!`, `<T>x`, overloads, abstract, `declare` fields, instantiation expressions | ok | formatting only, same |
| Static, dynamic and template `import()`, re-exports, `export *`, side-effect imports, `#imports`, `import.meta.resolve`, `new Worker` / `SharedWorker` / `threads.Worker(new URL)` | ok | formatting only, same |
| JSON imports `with { type: "json" }` | kept | kept, same |
| JSX automatic (fragments, spread then `key`, entities), `.tsx`, `.jsx` | ok | formatting only (`_jsx` aliases, tabs) |
| Shebang, `"use client"` / `"use server"` | dral-build re-adds them | oxc keeps them itself; same |
| `enum`, merged enums, `namespace` (nested, merged), parameter properties | ok | formatting only, same |
| `const enum` | inlined within the file | kept as a normal enum (`optimizeConstEnums` untested); same result |
| `useDefineForClassFields: false` | esbuild reads tsconfig, so the setter runs | **semantic difference** by default; matches once `OXC_TSCONFIG` maps it to `setPublicClassFields` and `removeClassFieldsWithoutInitializer` |
| Legacy decorators (`experimentalDecorators`), including parameter decorators | esbuild reads tsconfig and inlines helpers | **unsupported** by default (left in, SyntaxError). With `decorator.legacy`, correct, but the output imports `@oxc-project/runtime/helpers/decorate` (`work-tsconfig` vs `work-tsconfig-rt`) |
| Standard decorators, target node20 | lowered, works | **passed through silently**, SyntaxError in Node |
| Standard decorators / `accessor`, no `engines` (esnext) | passed through, SyntaxError in Node 26 | same failure |
| `accessor`, target node20 | lowered | **not lowered** |
| `using`, target node20 | lowered with inline helpers | correct only with `@oxc-project/runtime` installed |
| Target node14: `#x in o`, `this.#x \|\|= 0`, static blocks | lowered (and the class is renamed `_Counter`) | `#n in o` and `this.#n \|\|= 0` left as they are. Judged by reading the output; not run on Node 14 |
| `import x = require()` | `__require` shim that throws | bare `require`, throws in ESM. Both unsupported |
| `export =` | `__commonJS` wrapper, `export default`, works | **semantic**: emits `module.exports =` in ESM and fails |
| `.cjs` source | **broken today**: ESM (`export default require_legacy()`) written into a `.cjs` file | `sourceType: commonjs` keeps it CJS: works |
| Unused top-level code | removed (`bundle: true` tree-shakes) | kept |
| Top-level `const` / `let` / `class` | turned into `var` | kept as written |

**Source maps**, from `sourcemap-check.mjs`:

| Maps | Files | Exact | Same line | One line early | Wrong | Unmapped | Mappings start with `;` |
|---|---|---|---|---|---|---|---|
| dral-build today | 109 | 15 | 54 | **125** | 53 | 121 | 109 / 109 |
| esbuild + magic-string fix | 108 | 180 | 112 | 0 | 0 | 70 | 10 (shebang lines) |
| oxc pipeline | 113 | 400 | 122 | 0 | 0 | 11 | 13 |

- **Today's maps are one line early.** Examples:
  - `basic/src/cli.js`: `World` at output 7:22 traces to source 13:15, but it is at 14:24.
  - `greeting.js`: `return` traces to 6:7 instead of 7:2.
  - With the fix, both are exact.
- **Rewrites on the same line** (`probe-map-tsx-rewrite`, oxc pipeline): identifiers after a `.tsx`→`.js` rewrite on the same line trace exactly. Examples are `afterWorkerUrl` (2:99), `afterImport` (1:77) and `afterResolve` (3:72). Today `Worker` traces to 1:91 instead of 2:36.
- **The "keep esbuild" fix leaves the JS unchanged:** run-esbuild-fixed.mjs found it byte-identical to dral-build's for 109 of 109 files. Only the map changed.

**Loader without esbuild** (`loader-oxc.mjs`):

- Plain Node answers `Unknown file extension ".txt"`. The hooked worker answers `format: module` with `export default "Hello from a text file!";`.
- The prototype emits `src/greeting.txt.js` and rewrites the import to `import greeting from "./greeting.txt.js";`.
- Plain Node runs it and prints "Hello from a text file!".
- It took about 100 ms to start the two workers and 15 ms to compile.
- Today esbuild inlines the loaded module into each importer, so the map has 2 sources.

**Timing** over 109 files (`bench.mjs`):

| Pipeline | Cold, sequential | Warm, sequential | Warm, parallel | Per file |
|---|---|---|---|---|
| esbuild | 214–225 ms | 177–191 ms | 64–69 ms | 1.7 ms |
| esbuild + fix | 274 ms | 220 ms | 80–84 ms | 2.0 ms |
| oxc | 51 ms | 30–33 ms | 20 ms | 0.3 ms |

- A whole dral-build run took a median of 377 ms per case (from `esbMs` in `work-summary.json`). tsc for declarations dominates that time.
- **Install size:**
  - esbuild: about 11.4 MB native, and npm also leaves an 11 MB copy in `esbuild/bin`.
  - oxc-transform: about 9.8 MB (5.7 MB native and a 3.7 MB wasm fallback).
  - magic-string and @jridgewell together: about 0.5 MB.

## Conclusions

- **The recommendation was to keep esbuild and fix the maps** with magic-string and remapping on top of esbuild's map.
  - The fix is small and output-neutral: the JS is byte-identical, and no map is one line early any more.
  - oxc gives correct maps and per-file compiles about 6× faster. But the gain is about 150 ms over 109 files, in builds dominated by tsc.
- **oxc's gaps:**
  - Standard decorators and `accessor` are not lowered, and oxc gives no error.
  - Lowering of private fields for old targets is incomplete.
  - Helpers have to come from a runtime package (`@oxc-project/runtime`); oxc cannot inline them.
  - It reads no tsconfig.
  - `export =` is broken.
  - It is pre-1.0.
- **Bugs in dral-build at the time,** whichever way it went:
  - `.cjs` sources were turned into ESM.
  - `./x.jsx` imports were not rewritten.
  - With no `engines`, decorators and `accessor` passed through and failed even in Node 26.
- **What happened next:** the user's answer to that last point changed the question. Lowering and JSX should come from a loader the package brings, and dral-build's only built-in transform should be type stripping. That led to [../2026-11-27-node-strip-types](../2026-11-27-node-strip-types/), and dral-build now compiles with `module.stripTypeScriptTypes`, oxc-parser, magic-string and remapping (`395655a`), not with esbuild or oxc-transform.
- **Not tested:**
  - `mapSpecifier`.
  - Loaders other than import-loader: `registerHooks()`, redirects to another file, virtual modules, json/wasm/module-typescript answers.
  - Running any output on Node 14 or 20.
  - `emitDecoratorMetadata`, `optimizeConstEnums`, classic JSX and pragmas, `.mts`/`.cts`.
  - Real-world packages.
  - The esbuild-fix run skipped the loader cases.
