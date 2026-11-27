# node-esm-loader-to-esbuild

Prototype that converts Node.js ESM loader hooks into esbuild plugins, so a single loader implementation can work both at runtime (`node --import`) and at build time (esbuild).

> **Status:** Prototype. All 9 example loaders (`examples/text-loader/` and `examples/loaders/`) behave the same under Node and through the converter. See limitations below.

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

Working (each covered by a test scenario):

- Loaders that select imports by import attributes (`with { type: "text" }`)
- Resolve-only loaders (extensionless imports)
- Load-only loaders matched by extension (yaml, css-modules)
- Bare-specifier virtual modules (`virtual:env`)
- Non-file URLs from resolve (`https://`), kept in a custom namespace
- Source-to-source transforms of files esbuild handles itself (`.ts`), with or without `shortCircuit`
- `initialize` hooks, with data from `register()` or the `data` option

Still simplistic:

- The `nextResolve`/`nextLoad` the hooks get are stand-ins, not Node's: bare specifiers are handed back unresolved, and `nextLoad` reads only `file://` URLs and always reports `format: "module"`.
- Each `register()` call becomes its own esbuild plugin. esbuild takes the first plugin that answers, so several loaders do not chain the way Node chains them.
- Every file in the build goes through the load hook, so a slow hook slows the whole build.
