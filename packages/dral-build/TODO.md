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

## Done: loaders through Node's own hooks

`--import` loaders apply through node-hooks-to-esbuild, which now has
Node run the hooks in a worker (`register()` and `registerHooks()` alike)
and compares with plain Node to see what they changed. The collect-registers
package that used to find `register()` calls is removed.

## Done: declarations for JavaScript

Reached JavaScript files get inferred `.d.ts` files (tsc with `allowJs`;
JSDoc carried over). `.mjs`/`.cjs` get `.d.mts`/`.d.cts`. Any file without
a tsconfig (TypeScript or JavaScript) uses `@dral/tsconfig/modern`.

## Deliberately left out

- **Loaders that change a dependency's code.** Bare imports stay imports,
  so if the `--import` loaders transform a file in `node_modules` (a hook
  that lets a dependency's `.ts` run, or instrumentation), the output loads
  the dependency unchanged and behaves differently than under
  `node --import`. Not detected, not fixed: treat it as "loaders must not
  transform `node_modules`".
  - Detecting it: for a bare import, also load the resolved file through
    the hooked and the plain worker and fail if they differ (entry file
    only), or run a throwaway esbuild bundle of the dependency through the
    hooks plugin and fail if any file comes back changed (all its files).
  - Fixing it: inline the hooked dependency (duplicates it; breaks
    once-only packages such as React), or vendor it like dral-bundle does
    for workspace dependencies (compile it with the same hooks into
    `out/vendor/`, rewrite the import; still a private copy). Worth it only
    for the "dependency's `.ts`" kind: instrumentation never belongs in the
    output.

## Future questions

Each of these is an error (or unsupported) for now; decide when one comes up.

- **Imports with a computed path:** one inside the package
  (`` import(`./locales/${lang}.json`) ``, `import('./x/' + name)`) fails the
  build. esbuild would otherwise bundle every match into the importing file.
  One computed from the start (`import(url)`) is allowed (decided): it names
  no package file, like `fs.readFile(path)`.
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
