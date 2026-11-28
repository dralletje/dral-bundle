# Feature Decisions

## Rejected

### Built-in JSX

Transform JSX in the build, detecting Preact, Solid, etc. from `dependencies`.
**Rejected:** The build only strips types. JSX comes from a loader (`@dral/bundle/jsx-loader`), which takes the runtime from each file's `@jsxImportSource` pragma. No magic people might need to debug.

### Auto-detect module type

Infer ESM vs CJS from the `type` field.
**Rejected:** Only `"type": "module"` is supported. We error on anything else.

### Dual CJS/ESM output

Produce both CommonJS and ESM builds when the exports map has `import`/`require` conditions.
**Rejected:** ESM only.

### Auto-generate exports field

Infer an `exports` field from `main`/`module`/`types` if none exists.
**Rejected:** We don't touch that. It should already work as-is.

### CJS output support

Emit CommonJS for packages that need `require()`.
**Rejected:** ESM only, see above.

### CSS Modules / Asset imports

Special handling for `.module.css`, `.svg`, `.png`, etc.
**Rejected:** No special handling for non-TypeScript files beyond copying them. Relative paths stay the same.

### Watch mode (`--watch`)

Re-compile on file changes.
**Rejected:** These projects run natively in Node (type stripping) or via a bundler during development. This tool is for production builds only. `--watch` implies config to tweak.

### Incremental builds

Only recompile changed files.
**Rejected:** Same reasoning as watch mode. Production builds only.

### Build diagnostics

Print output size, a file list or other statistics after a build.
**Rejected:** The CLI prints the number of files compiled and the output folder; anything more is the user's own responsibility.

### Dry-run mode (`--dry-run`)

Show what would be compiled without writing.
**Rejected:** Users can use `npm pack --dry-run`.

### `typesVersions` support

Rewrite `typesVersions` field in output `package.json`.
**Rejected:** Instead, add `types` to subpath exports.

### `--check` mode

Compare build output against a known-good snapshot.
**Rejected:** Only useful for our own CI, no reason to expose it.

### tsconfig.json path aliases

Resolve `@/utils` style imports from `tsconfig.json` paths.
**Rejected:** Use `package.json` `imports` field instead (Node-native).

### Rewrite `#` imports to relative paths

Resolve `#utils` through `imports` at build time and write `./utils.ts.js`, so consumers need no `imports` support.
**Rejected:** The output keeps `#` imports (with the output extension) and the `imports` field. Node, TypeScript and the bundlers people use handle `imports`; a conditional mapping (`{ "node": …, "browser": … }`) has no single relative path anyway, and a computed `import()` of a `#` path needs `imports` regardless.

### Circular import detection

Warn on circular imports.
**Rejected:** People can have circular dependencies if they want. Node will warn them.

### `sideEffects` field handling

Preserve `sideEffects` in output `package.json`.
**Rejected (as a feature):** Already passed through since we only rewrite specific fields.
