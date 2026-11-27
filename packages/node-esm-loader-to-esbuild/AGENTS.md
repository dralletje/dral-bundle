# node-esm-loader-to-esbuild

## What This Package Does

Converts Node.js ESM loader hooks (the `resolve`/`load`/`initialize` functions exported by a customization hooks module) into esbuild plugins. This bridges the two plugin APIs so that a single loader implementation can work both at runtime (via `node --import`) and at build time (via esbuild).

Two entry points:

- `nodeLoaderToEsbuild(loaderPath, options?)` -- takes a path to a hooks module (the file that exports `resolve`/`load`/`initialize`) and returns an `esbuild.Plugin`.
- `nodeRegisterToEsbuild(registerFilePath)` -- takes a path to a register file (the file that calls `register()` from `node:module`) and returns `Promise<esbuild.Plugin[]>`, one plugin per `register()` call found.

## Important Files

| File | Purpose |
|------|---------|
| `src/index.ts` | Main implementation. Exports `nodeLoaderToEsbuild()` and `nodeRegisterToEsbuild()`. |
| `test/node-loader-to-esbuild.test.ts` | Tests 9 loader scenarios (0-8) by comparing Node loader output vs esbuild plugin output. |
| `test/node-register-to-esbuild.test.ts` | Tests `nodeRegisterToEsbuild()` with register files for text-loader, extensionless, initialize, and yaml loaders. |
| `examples/text-loader/` | Baseline example: text file imports via `with { type: "text" }`. Has hooks, register, and app files. |
| `examples/loaders/` | 8 loader implementations (yaml, virtual, css-modules, http, transform, extensionless, initialize, marker), each with a `-hooks.ts` and `-register.ts` file. |
| `examples/fixtures/` | App entry points and data files used by the loader examples. |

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

All 9 loader scenarios pass, both under Node and through the converter:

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

Scenario 8 guards the rule in `callLoadHook()`: in Node a load hook's result is final with or without `shortCircuit`, so the converter uses any result that differs from what `nextLoad` returned, and only hands the file back to esbuild when the hook passed it through unchanged. A load hook that throws becomes an esbuild error, as it would fail the import in Node.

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

For `file://` URLs the namespaced `path` is only a label, relative to esbuild's `absWorkingDir`: esbuild writes it into source maps and bundle comments, so an absolute path would make output differ per machine.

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
