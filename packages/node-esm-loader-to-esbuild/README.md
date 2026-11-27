# node-esm-loader-to-esbuild

Prototype that converts Node.js ESM loader hooks into esbuild plugins, so a single loader implementation can work both at runtime (`node --import`) and at build time (esbuild).

> **Status:** Proof-of-concept. Only simple scenarios work today (import-attribute-based loaders, resolve-only loaders). See limitations below.

This is a private workspace package -- not published to npm.

## API

### `nodeLoaderToEsbuild(loaderPath, options?)`

Takes the path to a hooks module (a file exporting `resolve`/`load`/`initialize`) and returns an `esbuild.Plugin`.

```ts
import { nodeLoaderToEsbuild } from "node-esm-loader-to-esbuild"
import * as esbuild from "esbuild"

let plugin = nodeLoaderToEsbuild("./my-loader-hooks.ts")

await esbuild.build({
  entryPoints: ["./app.ts"],
  bundle: true,
  plugins: [plugin],
})
```

Pass initialization data for loaders that use the `initialize` hook:

```ts
let plugin = nodeLoaderToEsbuild("./my-loader-hooks.ts", {
  data: { prefix: "[LOG] " },
})
```

### `nodeRegisterToEsbuild(registerFilePath)`

Takes the path to a register file (a file that calls `register()` from `node:module`) and returns a `Promise<esbuild.Plugin[]>` -- one plugin per `register()` call.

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

## Tests

```
node --test 'test/**/*.test.ts'
```

## Limitations

Currently working:

- Loaders that use import attributes to select which imports to handle (e.g., `with { type: "text" }`)
- Resolve-only loaders (e.g., extensionless import resolution)

Known gaps (not yet working):

- Load-only loaders with no resolve hook (yaml, css-modules)
- Bare specifier virtual modules (`virtual:env`)
- Non-file URL protocols (`https://`, custom schemes)
- Source-to-source transforms on files esbuild handles natively (`.ts`)
- Some `initialize` hook scenarios
