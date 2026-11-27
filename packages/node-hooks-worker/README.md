# node-hooks-worker

Ask Node, with a given set of module customization hooks installed, how it would resolve a specifier or load a URL, without running any module.

```ts
import { startHooksWorker } from "node-hooks-worker"

// What `node --import ./register.mjs` would do, from packageDir
let worker = await startHooksWorker({
  kind: "import",
  specifiers: ["./register.mjs"],
  parentURL: pathToFileURL(packageDir + "/").href,
})

await worker.resolve("virtual:env", parentURL, {}) // { ok: true, url: "virtual:env" }
await worker.load("file:///…/app.ts", {})          // { ok: true, format: "module-typescript", source: "…" }
await worker.close()
```

Setups:

- `{ kind: "import", specifiers, parentURL }`: the `--import` modules, in order, resolved from `parentURL` as Node resolves `--import` from its working directory (paths or package names). They may call `register()` or `registerHooks()`.
- `{ kind: "hooks", file, data }`: a hooks module, `register()`ed with `data`.
- `{ kind: "none" }`: plain Node, to compare against.

This is a private workspace package -- not published to npm.

## How it works

The worker installs the hooks, then adds one more `registerHooks()` probe. `registerHooks()` hooks run last-registered first, and before `register()` hooks, so the probe sees every request first:

- a resolve request resolves the specifier from the given parent through the whole chain;
- a load request loads the URL through the whole chain (with a query parameter that makes each request unique, removed before the package's hooks see it), records `{ format, source }`, and hands Node an empty module in its place, so nothing runs.

The worker is unref'd except while a request waits, so a process that never calls `close()` can still exit.

## Caveats

- `source` comes back `null` for CommonJS under `register()` (Node's CommonJS loader reads the file itself).
- Every load request leaves one empty module in the worker's module map: fine for a build, not for a long-lived process.
- Hooks that return `format: "builtin"` or `"wasm"` are untested.
