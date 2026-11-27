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

## Open questions

- Imports with a computed path (`` import(`./locales/${lang}.json`) ``): the
  search cannot follow them. Start as an error?
- `new URL` to a `.css` (or other processed) file gets the file as it is.
  Processing it and handing back its URL is not supported yet.
- Other APIs that load code from a URL, beyond `new Worker`/`new SharedWorker`:
  `module.register("./hooks.ts", import.meta.url)`, `import.meta.resolve`,
  `child_process.fork`, `navigator.serviceWorker.register`, worklet
  `addModule`. A `new URL` to code inside them fails the build for now.
