# node-esm-loader-to-esbuild

## What This Package Does

Applies Node.js module customization hooks in an esbuild build, so a single loader implementation can work both at runtime (via `node --import`) and at build time (via esbuild). Node runs the hooks itself, in a worker; see README.md "How it works".

Two entry points:

- `nodeImportsToEsbuild(specifiers, cwd)` -- what `node --import a --import b` would apply: the `--import` modules (paths or package names, resolved from `cwd`) run in order in one worker, so their hooks chain as in Node. Returns one `esbuild.Plugin`.
- `nodeRegisterToEsbuild(registerFilePath)` -- one `--import` file: `[nodeImportsToEsbuild([file], process.cwd())]`.
- `nodeLoaderToEsbuild(loaderPath, options?)` -- takes a hooks module (exporting `resolve`/`load`/`initialize`) and returns an `esbuild.Plugin`, applied as `register(loaderPath, { data })` would.

## Important Files

| File | Purpose |
|------|---------|
| `src/index.ts` | Re-exports the entry points below. |
| `src/plugin.ts` | `hooksPlugin(name, setup)`: the esbuild plugin. Asks a hooked and a plain worker (the node-hooks-worker package), uses the hooked answer where they differ. |
| `src/imports.ts` | `nodeImportsToEsbuild()` and `nodeRegisterToEsbuild()`. |
| `src/loader.ts` | `nodeLoaderToEsbuild()`. |
| `test/node-loader-to-esbuild.test.ts` | Tests 9 loader scenarios (0-8) by comparing Node loader output vs esbuild plugin output. |
| `test/node-register-to-esbuild.test.ts` | Tests `nodeRegisterToEsbuild()` with `--import` files: text-loader, extensionless, initialize, yaml, and `registerHooks()` (sync-marker). |
| `examples/text-loader/` | Baseline example: text file imports via `with { type: "text" }`. Has hooks, register, and app files. |
| `examples/loaders/` | Loader implementations (yaml, virtual, css-modules, http, transform, extensionless, initialize, marker), each with a `-hooks.ts` and `-register.ts` file, plus `sync-marker-register.ts` (`registerHooks()`). |
| `examples/fixtures/` | App entry points and data files used by the loader examples. |

## How Tests Work

Tests use the Node.js built-in test runner:

```
node --test 'test/**/*.test.ts'
```

Each test scenario:
1. Runs an app with the Node ESM loader (`node --import <register> <app>`) and captures stdout.
2. Builds the same app with the converter, writes the bundle to a temp file, runs it, and captures stdout.
3. Asserts both outputs match.

### Current Test Status

All scenarios pass, both under Node and through the converter:

| # | Loader | What it exercises |
|---|--------|-------------------|
| 0 | text-loader | import attributes (`with { type: "text" }`) |
| 1 | yaml-loader | load-only loader, matched by extension |
| 2 | virtual-modules | bare specifier resolved to a synthetic module |
| 3 | css-modules | load-only loader for `.module.css` |
| 4 | http-loader | `https://` URLs from resolve, in a custom namespace |
| 5 | transform-loader | source-to-source transform of `.ts` |
| 6 | extensionless-resolve | resolve-only loader |
| 7 | initialize-loader | `initialize` hook with data |
| 8 | marker-loader | transform that calls `nextLoad()` and returns **without** `shortCircuit` |
| – | sync-marker | the same transform through `registerHooks()` |

A load hook that throws becomes an esbuild error, as it would fail the import in Node.

## Key Technical Details

- **Pass-through detection** compares with plain Node, answered by a second worker without hooks (one per process): the same answer means the hooks did nothing, and esbuild proceeds as without the plugin. Both failing also means "leave it to esbuild" (e.g. a `.tsx`, which Node cannot load).
- **Probe order:** `registerHooks()` hooks run last-registered first, and before any `register()` hooks, so the probe, added after the package's hooks, always sees a request first.
- **Unique URLs:** each load request adds a query parameter (removed before the package's hooks see the URL); otherwise Node answers a repeat from its module cache.
- **`source`** comes back as a string, Buffer or Uint8Array, or not at all (CommonJS under `register()`: esbuild reads the file then). JSON needs `type: "json"`, which the probe adds.
- **Loaders from formats:** `module-typescript`/`commonjs-typescript` → ts (tsx for `.tsx`), `json` → json, `wasm` → file; plain `module`/`commonjs` keep `.ts`/`.tsx`/`.jsx` by extension, else js.
- **Non-code imports** (`.txt`, `.yaml`) that the hooks load differently are resolved to their path, so esbuild loads them through the hooks even where a later plugin would mark them external (dral-build). Code is left to esbuild: a file-by-file build compiles it on its own, with the same hooks.

## Package Configuration

- Private workspace package (`"private": true`)
- ESM only (`"type": "module"`)
- Exports `./src/index.ts` directly (no build step; relies on TypeScript-aware tooling)
- Dependencies: `esbuild`, `node-hooks-worker` (workspace)
