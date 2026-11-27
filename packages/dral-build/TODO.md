# TODO

## Planned: the output is what the package references

Goal: every project-local file a package uses is reached through a reference
the build can see, and the output holds exactly those files.

- **References:** imports (static, dynamic, re-exports), and
  `new URL("./literal", import.meta.url)` (done: see `src/url-references.ts`).
  Paths built any other way (`path.resolve(__dirname, …)`, `fs.readFile("./x")`,
  computed strings) are not supported.
- **Entry points:** `main`, `bin`, `exports` (non-JS targets such as `.css`
  and `.json` included), followed through references.
- **`files` lists extras:** files copied as they are, on top of what the
  search reaches. If `files` matches a file the build transforms (anything
  that goes through esbuild, `.js` included), the build fails. A file copied
  unchanged either way (an imported `.json`) may overlap.
- **Output `package.json` drops `files`:** `out/` already holds exactly what
  ships; keeping `files` would make `npm pack` leave the compiled code out.
- README, LICENSE and CHANGELOG are copied as npm does.
- The packages in this repo drop their `"files": ["src"]`, which would fail.
- A file only a loader inlined (e.g. `.css` through an `--import` loader) is
  no longer referenced by the output, so it is not copied.

## Future questions

Each of these is an error (or unsupported) for now; decide when one comes up.

- **Imports with a computed path** (`` import(`./locales/${lang}.json`) ``):
  the search cannot follow them. Start as an error?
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
  seems to get `"types": "src/index.d.ts"` in its output, and that file may
  not exist. Not checked yet.
