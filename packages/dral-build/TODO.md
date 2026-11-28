# TODO

## Done: the output is what the package references

Every project-local file a package ships is reached through a reference the
build can see, and the output holds exactly those files (`src/reach.ts`,
the loop in `src/index.ts`).

- **Entry points:** `main`, `module`, `types`, `bin`, `exports` (all
  conditions; `*` patterns expanded to the files they match). A missing
  target, a folder or a path outside the package fails the build.
- **References:** relative and `#` imports (static, dynamic, re-exports;
  `#` through the `imports` field), `import.meta.resolve("./literal")` and
  `new URL("./literal", import.meta.url)`, found in one oxc-parser pass.
  Type-only imports are stripped, so not followed for JavaScript; tsc still
  writes their `.d.ts`.
- **`files` lists extras:** copied as they are. Listing a file the build
  compiles fails the build; a file copied either way (an imported `.json`)
  may be listed.
- The output `package.json` drops `files`. README, LICENSE/LICENCE and
  CHANGELOG at the package root are always copied.
- A file a loader turns into a module (`.txt` through an `--import` loader)
  is written as its own module (`greeting.txt.text.js`); the loader files
  themselves are not copied.

## Done: loaders through Node's own hooks

`--import` loaders apply through node-hooks-worker directly: Node runs the
hooks in a worker (`register()` and `registerHooks()` alike), and a second,
plain worker shows what they changed. node-hooks-to-esbuild (the esbuild
plugin wrapper) and collect-registers are removed.

## Done: type stripping only, ESM only

esbuild is gone from compilation: files get Node's own type stripping and
nothing else (JSX, lowering, decorators come from loaders). Output files
keep the source's full name (`hello.ts.js`). CommonJS (`.cjs`, `.cts`, a
CommonJS loader answer) fails the build.

## Done: declarations for JavaScript

Reached JavaScript files get inferred `.d.ts` files (tsc with `allowJs`;
JSDoc carried over). `.mjs` gets `.d.mts`. Any file without a tsconfig
(TypeScript or JavaScript) uses `@dral/tsconfig/modern`.

## Deliberately left out

- **Loaders that change a dependency's code.** Bare imports stay imports,
  so if the `--import` loaders transform a file in `node_modules` (a hook
  that lets a dependency's `.ts` run, or instrumentation), the output loads
  the dependency unchanged and behaves differently than under
  `node --import`. Not detected, not fixed: treat it as "loaders must not
  transform `node_modules`".
  - Detecting it: for a bare import, also load the resolved file through
    the hooked and the plain worker and fail if they differ (entry file
    only), or load every file of the dependency through both workers and
    fail if any comes back changed (all its files).
  - Fixing it: inline the hooked dependency (duplicates it; breaks
    once-only packages such as React), or vendor it like dral-bundle does
    for workspace dependencies (compile it with the same hooks into
    `out/vendor/`, rewrite the import; still a private copy). Worth it only
    for the "dependency's `.ts`" kind: instrumentation never belongs in the
    output.

## Future questions

Each of these is an error (or unsupported) for now; decide when one comes up.

- **Imports with a computed path** (decided): left as they are and not
  followed, inside the package or not. The files they might load ship only
  if something else reaches them or `files` lists them.
- **Processed assets:** `new URL` to a `.css` (or other processed) file gets
  the file as it is. Processing it and handing back its URL is not supported.
- **Other APIs that load code from a URL**, beyond `new Worker` /
  `new SharedWorker`. A `new URL` to code passed to any of them fails the
  build. Candidates:
  - Node: `module.register(new URL(…))`, and its two-argument form
    `register("./hooks.ts", import.meta.url)`, which is not a `new URL` and
    is not seen at all yet. (`import.meta.resolve("./x.ts")` is done.)
    `child_process.fork(path)`, `cluster.setupPrimary({ exec })`.
  - Browser: `navigator.serviceWorker.register(url)`, worklet `addModule(url)`
    (audio, paint), `importScripts(url)` in classic workers, `script.src`.
