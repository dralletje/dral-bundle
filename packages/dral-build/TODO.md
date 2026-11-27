# TODO

## Done: the output is what the package references

Every project-local file a package ships is reached through a reference the
build can see, and the output holds exactly those files (`src/reach.ts`,
the loop in `src/index.ts`).

- **Entry points:** `main`, `module`, `types`, `bin`, `exports` (all
  conditions; `*` patterns expanded to the files they match). A missing
  target, a folder or a path outside the package fails the build.
- **References:** relative and `#` imports (static, dynamic, re-exports, as
  esbuild resolves them; `#` through the `imports` field) and
  `new URL("./literal", import.meta.url)`. Type-only imports are not followed
  for JavaScript; tsc still writes their `.d.ts`.
- **`files` lists extras:** copied as they are. Listing a file the build
  compiles fails the build; a file copied either way (an imported `.json`)
  may be listed.
- The output `package.json` drops `files`. README, LICENSE/LICENCE and
  CHANGELOG at the package root are always copied.
- A file only a loader inlined (`.txt` through an `--import` loader) is not
  copied, nor are the loader files themselves.

## Next: loaders through registerHooks

collect-registers only sees `module.register()` (deprecated in Node 26,
DEP0205) and fails on `module.registerHooks()`. An experiment (Node 26.13.1)
showed a worker can hand back the hooked source of a file without running it:
run the package's `--import` file in the worker, then add one more
`registerHooks` probe whose `load` calls `nextLoad`, records
`{ format, source }` and answers with an empty module. Works for both
`register()` and `registerHooks()`; `format` comes back as e.g.
`module-typescript` (types not yet stripped). Caveats seen: `source` is a
string, Buffer or Uint8Array (or missing for plain CommonJS under
`register()`), JSON needs `type: "json"`, each request needs a unique URL,
and the worker's module map grows by one empty module per request.

## Future questions

Each of these is an error (or unsupported) for now; decide when one comes up.

- **Imports with a computed path:** one inside the package
  (`` import(`./locales/${lang}.json`) ``, `import('./x/' + name)`) fails the
  build. esbuild would otherwise bundle every match into the importing file.
  One computed from the start (`import(url)`) names no package file and is
  left alone, like `fs.readFile(path)`.
- **Processed assets:** `new URL` to a `.css` (or other processed) file gets
  the file as it is. Processing it and handing back its URL is not supported.
- **Other APIs that load code from a URL**, beyond `new Worker` /
  `new SharedWorker`. A `new URL` to code passed to any of them fails the
  build. Candidates:
  - Node: `module.register(new URL(…))`, and its two-argument form
    `register("./hooks.ts", import.meta.url)`, which is not a `new URL` and
    is not seen at all yet. `import.meta.resolve("./x.ts")`.
    `child_process.fork(path)`, `cluster.setupPrimary({ exec })`.
  - Browser: `navigator.serviceWorker.register(url)`, worklet `addModule(url)`
    (audio, paint), `importScripts(url)` in classic workers, `script.src`.
- **A `.ts` file without a tsconfig** fails the build. Keep that, or fall
  back to defaults?
- **`types` for a JavaScript `main`:** a package whose `main` is a `.js` file
  gets `"types": "src/index.d.ts"` in its output, and that file does not
  exist (see the "runtime-import-test" TOML case).
