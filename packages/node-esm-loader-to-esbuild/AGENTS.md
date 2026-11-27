# node-esm-loader-to-esbuild

## What This Package Does

Converts Node.js ESM loader hooks (the `resolve`/`load`/`initialize` functions exported by a customization hooks module) into esbuild plugins. This bridges the two plugin APIs so that a single loader implementation can work both at runtime (via `node --import`) and at build time (via esbuild).

Two entry points:

- `nodeLoaderToEsbuild(loaderPath, options?)` -- takes a path to a hooks module (the file that exports `resolve`/`load`/`initialize`) and returns an `esbuild.Plugin`.
- `nodeRegisterToEsbuild(registerFilePath)` -- takes a path to a register file (the file that calls `register()` from `node:module`) and returns `Promise<esbuild.Plugin[]>`, one plugin per `register()` call found.

## Important Files

| File | Purpose |
|------|---------|
| `src/index.ts` | Main implementation. Exports `nodeLoaderToEsbuild()` and `nodeRegisterToEsbuild()`. ~420 lines. |
| `test/node-loader-to-esbuild.test.ts` | Tests 7 loader scenarios (0-7) by comparing Node loader output vs esbuild plugin output. |
| `test/node-register-to-esbuild.test.ts` | Tests `nodeRegisterToEsbuild()` with register files for text-loader, extensionless, initialize, and yaml loaders. |
| `examples/text-loader/` | Baseline example: text file imports via `with { type: "text" }`. Has hooks, register, and app files. |
| `examples/loaders/` | 7 loader implementations (yaml, virtual, css-modules, http, transform, extensionless, initialize), each with a `-hooks.ts` and `-register.ts` file. |
| `examples/fixtures/` | App entry points and data files used by the loader examples. |
| `instructions/gaps-and-fixes.md` | Detailed analysis of which test scenarios fail and why, with required fixes. |

## How Tests Work

Tests use the Node.js built-in test runner:

```
node --test 'test/**/*.test.ts'
```

Each test scenario:
1. Runs an app with the Node ESM loader (`node --import <register> <app>`) and captures stdout.
2. Builds the same app with `nodeLoaderToEsbuild()`, writes the bundle to a temp file, runs it, and captures stdout.
3. Asserts both outputs match.

### Current Test Status

This is a prototype. Only **2 of 7** loader scenarios currently pass:

| # | Loader | Status | Issue |
|---|--------|--------|-------|
| 0 | text-loader (import attributes) | PASS | -- |
| 1 | yaml-loader (load-only, extension match) | FAIL | Load-only loaders in default namespace not invoked for unknown extensions |
| 2 | virtual-modules (bare specifier) | FAIL | Bare specifiers without import attributes skipped by resolve |
| 3 | css-modules (load-only, .module.css) | FAIL | Same as #1 |
| 4 | http-loader (https:// URLs) | FAIL | Non-file:// URLs from resolve not routed to custom namespace |
| 5 | transform-loader (source transform) | FAIL (silent) | Transform never applied; esbuild loads .ts itself |
| 6 | extensionless-resolve (resolve-only) | PASS | -- |
| 7 | initialize-loader (initialize hook) | FAIL | Import attribute routing issue for .txt files |

See `instructions/gaps-and-fixes.md` for the full breakdown and required fixes.

## Key Technical Details

### API Translation

The core challenge is mapping between two different plugin APIs:

- **esbuild `onResolve` args** (`args.path`, `args.resolveDir`, `args.importer`, `args.with`) are translated to **Node resolve context** (`specifier`, `context.parentURL`, `context.importAttributes`).
- **Node resolve result** (`{ url, shortCircuit }`) is translated back to **esbuild resolve result** (`{ path, namespace, pluginData }`).
- **Node load result** (`{ format, source, shortCircuit }`) is translated to **esbuild load result** (`{ contents, loader }`).
- Node `format: "module"` maps to esbuild `loader: "js"`. File extensions like `.ts` are preserved as esbuild loaders for transform-style hooks.

### Namespace and pluginData

Imports handled by a loader's resolve hook are placed in the `"node-esm-loader"` namespace. The resolved URL and import attributes are passed via `pluginData` so the load hook can access them:

```ts
pluginData: { importAttributes, resolvedUrl: result.url }
```

### nextResolve / nextLoad Callbacks

The converter provides default implementations of `nextResolve` and `nextLoad` that the loader hooks call to delegate to the "next" handler:

- `defaultNextResolve` -- resolves relative paths against `args.resolveDir`, passes through `file://` and `node:` URLs.
- `defaultNextLoad` -- reads files from disk via `file://` URLs.

### Pass-through Detection

The `onResolve` handler tracks whether `nextResolve` was called and whether the hook changed the result. If the hook just passed through (called `nextResolve` without modifying the result and no import attributes are present), the converter returns `undefined` to let esbuild handle it normally. This avoids unnecessarily routing every import through the custom namespace.

### collect-registers Dependency

`nodeRegisterToEsbuild()` uses the `collect-registers` workspace package to extract `register()` calls from a register file without executing them in the current process. It returns the specifier, parentURL, and data for each call.

## Package Configuration

- Private workspace package (`"private": true`)
- ESM only (`"type": "module"`)
- Exports `./src/index.ts` directly (no build step; relies on TypeScript-aware tooling)
- Dependencies: `esbuild`, `collect-registers` (workspace)
