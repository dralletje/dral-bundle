# nodeLoaderToEsbuild: Gaps and Required Fixes

## Test Results: 2 pass, 1 silently wrong, 5 fail

| # | Loader | Node | esbuild via converter | Root cause |
|---|--------|------|-----------------------|------------|
| 0 | **text-loader** (import attributes) | ✅ | ✅ | — |
| 1 | **yaml-loader** (load-only, by extension) | ✅ | ❌ | Load-only loaders with no resolve hook are never invoked |
| 2 | **virtual-modules** (bare specifier → synthetic) | ✅ | ❌ | Bare specifiers without import attributes are skipped |
| 3 | **css-modules** (load-only, .module.css) | ✅ | ❌ | Same as #1 — load-only, no resolve hook |
| 4 | **http-loader** (https:// protocol) | ✅ | ❌ | Non-file:// URLs from resolve can't be passed to esbuild |
| 5 | **transform-loader** (source-to-source) | ✅ | ⚠️ **silently wrong** | Transform is never applied — esbuild loads .ts files itself |
| 6 | **extensionless-resolve** (resolve-only) | ✅ | ✅ | — |
| 7 | **initialize-loader** (initialize hook + config) | ✅ | ❌ | `initialize()` is never called; also same import-attribute issue |

## Detailed Breakdown of Each Gap

### Gap 1: Load-only loaders are never invoked (yaml, css-modules)

**Affected:** #1 yaml-loader, #3 css-modules

The converter only routes files to the loader's `load` hook if they were first captured by the `onResolve` hook into the `"node-esm-loader"` namespace. But the current `onResolve` **bails out immediately when there are no import attributes** (`Object.keys(importAttributes).length === 0`). Since `import config from "./config.yaml"` has no import attributes, the resolve hook returns `undefined`, esbuild resolves it normally, and then esbuild tries to load `.yaml` natively — which it can't.

**What's needed:** When a loader exports only a `load` hook (no `resolve`), the converter needs to intercept files in `onResolve` based on what the load hook would match (e.g., by file extension), route them into the custom namespace, and then call the load hook. Alternatively, register an `onLoad` in the **default** namespace (not just `"node-esm-loader"`) so it can intercept files that esbuild resolved normally.

### Gap 2: Bare specifiers without import attributes are skipped (virtual-modules)

**Affected:** #2 virtual-modules

The `onResolve` hook bails out when `Object.keys(importAttributes).length === 0`. But `import env from "virtual:env"` has no import attributes — the loader decides to handle it based on the **specifier prefix** (`virtual:`), not attributes. The converter never calls the loader's resolve hook, so esbuild tries to resolve `virtual:env` as a package and fails.

**What's needed:** The converter should always call the loader's resolve hook for every import (or at least not skip based solely on import attributes). The bail-out heuristic is too aggressive.

### Gap 3: Non-file:// URLs can't be represented in esbuild (http-loader)

**Affected:** #4 http-loader

The loader's resolve hook returns `{ url: "https://example.com/api/greeting.js" }`. The converter checks `if (result.url.startsWith("file://"))` and only handles file URLs — anything else is silently dropped. Even if it didn't drop it, esbuild's `onResolve` return value requires a filesystem `path`, not a URL. The converter would need to use a **custom namespace** to represent non-file URLs and pass the URL through `pluginData`.

**What's needed:** When the resolve hook returns a non-file:// URL, the converter should map it into a virtual namespace (e.g., `namespace: "node-esm-loader"` with `path` set to the URL string) and pass the original URL through `pluginData` so the load hook can use it.

### Gap 4: Source-to-source transforms are silently skipped (transform-loader)

**Affected:** #5 transform-loader

This loader has no resolve hook and matches ALL `.ts` files in its load hook. The converter never routes `.ts` files into the `"node-esm-loader"` namespace (because there's no resolve hook to do so, and the bail-out skips them). esbuild loads `.ts` files with its own built-in TypeScript loader, completely bypassing the Node loader's transform.

Even if the files were routed correctly, there's a subtlety: the transform loader calls `nextLoad()` to get the original source, then modifies it. In the converter, `defaultNextLoad` reads the raw file — but for `.ts` files, the loader expects to get the TypeScript source and return modified TypeScript. The converter would need to handle the format correctly (return the source as TypeScript so esbuild can still process it after the transform).

**What's needed:** The converter needs an `onLoad` in the **default namespace** that intercepts files the load hook would match, calls the load hook, and returns the result. For transform-style loaders, the esbuild `loader` should be set based on the file extension (e.g., `"ts"` for `.ts` files) so esbuild still processes the transformed source.

### Gap 5: `initialize()` hook is never called (initialize-loader)

**Affected:** #7 initialize-loader

The converter does `await import(loaderUrl)` to get the hooks, but never calls `hooks.initialize(...)`. In Node, the `register()` call passes `data` to the `initialize` hook before any resolve/load calls. The converter has no mechanism to accept or forward this configuration.

**What's needed:** `nodeLoaderToEsbuild()` needs an optional second argument for initialization data, e.g. `nodeLoaderToEsbuild(loaderPath, { data: { prefix: "[PREFIXED] " } })`. During `setup()`, if the loader exports `initialize`, call it with the provided data.

Additionally, this loader also has the same import-attribute routing issue as Gap 1 (it uses `with { type: "text" }` but the `.txt` file also needs to be routed through the load hook).

## Summary of Required Changes to `nodeLoaderToEsbuild`

1. **Don't skip imports without attributes** — always call the resolve hook if one exists, regardless of whether import attributes are present
2. **Support load-only loaders** — register an `onLoad` in the default namespace (not just the custom namespace) so loaders without a resolve hook can still intercept files by URL/extension pattern
3. **Handle non-file:// URLs** — when the resolve hook returns a non-file URL (http:, virtual:, etc.), map it to a virtual path in a custom namespace and pass the URL through pluginData
4. **Support source-to-source transforms** — when the load hook calls `nextLoad` and transforms the result, the converter needs to provide a working `nextLoad` and set the correct esbuild `loader` for the file type
5. **Call `initialize()` if exported** — accept optional init data in the API and call the hook during setup
