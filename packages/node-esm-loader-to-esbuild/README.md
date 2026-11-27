# node-esm-loader-to-esbuild

Applies Node.js module customization hooks in an esbuild build, so a single loader implementation works both at runtime (`node --import`) and at build time (esbuild).

Node runs the hooks itself, in a worker: async hooks from `register()` and sync hooks from `registerHooks()` alike, chained the way Node chains them.

> **Status:** Prototype. All example loaders (`examples/text-loader/` and `examples/loaders/`) behave the same under Node and through the converter.

This is a private workspace package -- not published to npm.

## API

### `nodeRegisterToEsbuild(registerFilePath)`

Takes the path to an `--import` file (one that calls `register()` or `registerHooks()` from `node:module`) and returns a `Promise<esbuild.Plugin[]>` with one plugin that applies every hook the file installs.

```ts
import { nodeRegisterToEsbuild } from "node-esm-loader-to-esbuild"
import * as esbuild from "esbuild"

let plugins = await nodeRegisterToEsbuild("./register.ts")

await esbuild.build({
  entryPoints: ["./app.ts"],
  bundle: true,
  plugins,
})
```

### `nodeImportsToEsbuild(specifiers, cwd)`

What `node --import a --import b` would apply: the `--import` modules run in this order, in one worker, so their hooks chain as in Node. Each specifier is a path or a package name, resolved from `cwd` as Node resolves `--import` from its working directory.

```ts
let plugin = nodeImportsToEsbuild(["tsx", "./loaders/register.ts"], packageDir)
```

### `nodeLoaderToEsbuild(loaderPath, options?)`

Takes the path to a hooks module (a file exporting `resolve`/`load`/`initialize`) and returns an `esbuild.Plugin`, applying it as `register(loaderPath, { data })` would.

```ts
let plugin = nodeLoaderToEsbuild("./my-loader-hooks.ts", {
  data: { prefix: "[LOG] " },
})
```

## How it works

- A worker installs the hooks (runs the `--import` file, or `register()`s the hooks module), then adds one more `registerHooks()` probe on top. The probe answers resolve and load requests through Node's full hook chain and hands Node an empty module in place of the real one, so no code of the build runs.
- A second worker, without hooks, answers the same requests as plain Node. Where both agree, the hooks passed through and esbuild does what it would do without the plugin.
- Where they differ:
  - a resolve to another file gives esbuild that path;
  - a resolve to a non-file URL (`virtual:env`, `https://…`) puts the module in the `node-esm-loader` namespace, loaded through the hooks;
  - a load gives esbuild the hooked source, with a loader from Node's `format` (`module-typescript` → ts, `json` → json, …);
  - an import of a non-code file (`.txt`, `.yaml`) that the hooks load differently is loaded through them even when esbuild would otherwise leave it external, since the output runs without the hooks. Code files are left to esbuild.

## Tests

```
node --test 'test/**/*.test.ts'
```

## Limitations

- Each request means a round trip to both workers, so a large bundle pays for every file twice.
- The hooked worker keeps one empty module per load request; fine for a build, not for a long-lived process.
- A `register()` call in the `--import` file prints Node's DEP0205 deprecation warning, as it would at runtime.
