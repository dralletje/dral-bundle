# AGENTS.md

## Project overview

`@dral/build` compiles a TypeScript package for publishing by writing what Node itself would run: each file with its types stripped as Node's strip mode does (the `strip-types` workspace package, tested against Node's own `module.stripTypeScriptTypes`), through the package's own `--import` loaders when it has any. Nothing else is transformed: no JSX, no syntax lowering, no decorators; a package that needs those brings a loader. It rewrites import paths to the output names, generates `.d.ts` files with tsc, and rewrites `package.json` for publishing. The CLI command is `dral-build`; output goes to `out/` by default. ESM only: CommonJS is refused.

The README lists the behaviour in detail; this file is about the code.

## Important files

```
src/
  index.ts                build({ packageDir, outDir, mapSpecifier? }): the pipeline, bin chmod. Exports outputNameFor.
  cli.ts                  CLI entry point: --out and a positional dir, calls build().
  output-names.ts         Naming: outputNameFor (hello.ts -> hello.ts.js; .js/.mjs keep their name),
                          declarationNameFor (hello.ts -> hello.ts.d.ts), isCodeFile, isCommonJsFile,
                          defaultFormat (Node's format for an extension, without loaders).
  loading.ts              How files are loaded: plainLoading (disk + defaultFormat) or hooksLoading (two
                          node-hooks-worker workers, one with the package's loaders and one as plain
                          Node, compared to see what the loaders change). load, loaderModule (a non-code
                          file a loader makes a module of), resolve (redirect + the import attributes
                          Node keeps the module under).
  compile.ts              compileItem: writes one item (code / asset / loader module). loadItem, strips
                          types, findReferences (one oxc-parser pass: imports, exports, import(),
                          import.meta.resolve, new URL / workers), rewrites them with magic-string (and
                          adds a bin's shebang), returns the items they reach. writeWithSourceMap: the
                          magic-string map (stripping keeps positions), composed with a loader's inline map.
  reach.ts                Entry points from package.json (main, module, types, bin, exports with
                          patterns), binFiles, isRelativeSpecifier, #imports resolution (Node's longest
                          pattern, via package-exports' matchSubpath), the exists / inside-the-package check.
  discover.ts             Extra files: what "files" matches, plus README/LICENSE/CHANGELOG.
  declarations.ts         tsc via the incubator module, renames tsc's hello.d.ts to hello.ts.d.ts, then
                          rewrites declaration imports and ships hand-written .d.ts files they reach.
  rewrite-imports.ts      declarationSpecifiers / rewriteDeclarationImports: every module specifier in a
                          .d.ts, from oxc-parser's syntax tree, rewritten by span.
  rewrite-package-json.ts Rewrites main, bin, exports, imports, module, types for the output names;
                          adds types conditions; drops devDependencies, scripts and files.
  incubator/
    project-declarations.ts  Standalone: tsc per nearest tsconfig.json (see Declarations below).
                          Imported as #incubator/project-declarations.ts.
    exists.ts             exists(path), shared by declarations.ts and project-declarations.ts.

test/
  test.ts                 Snapshot tests over test-fixtures/ (with directory-snapshot): builds each
                          fixture, compares output vs expected byte for byte (source maps included).
  toml.test.ts            Runs every test/toml/*.toml case through build() with @dral/toml-tests.
  toml/*.toml             Small cases written inline: input files and expected output files.
  map-specifier.test.ts   The mapSpecifier option.
  node-options.test.ts    build() fails on loader flags in NODE_OPTIONS.
  inline-source-map.test.ts  A loader's inline source map, composed byte for byte.
  bin.test.ts             A bin without a shebang: shebang added, source map shifted, chmod 755.
  out-dir.test.ts         build() refuses an output folder that holds the package.

test-fixtures/            Cases too big for TOML, or that need source maps and real files.
  all-import-styles/      Every import/export style.
  basic/                  TS + TSX (through a JSX loader) + bin + exports.
  complex-exports/        Nested conditional exports map.
  import-loader/          A register() loader that turns a .txt into a module (greeting.txt.text.js).
  jsx/                    JSX through a loader in node.config.json.
```

Each fixture has `input/` (source package), `expected/` (known-good output), and `output/` (generated at test time, gitignored).

## Build pipeline

`src/index.ts`, in order:

1. **Clean** `outDir` (refused when it is the package folder or above it); a failed build removes it again
2. **Read and validate** `package.json` (`"type": "module"` required)
3. **Loaders**: package-loaders lists the `--import` loaders Node would apply (node.config.json, then scripts); with any, start the hooks workers, else load from disk
4. **Write what the entry points reach**, breadth first, as many items at once as the machine has cores. Each item is written once per output path; each code item reports the items its references reach, which are written next:
   - code: loaded (through the loaders), refused if CommonJS, types stripped, references rewritten, a shebang added to a `bin` file without one
   - asset: copied as it is
   - loader module: a non-code file a loader makes a module of, at `<file>.js` or `<file>.<type>.js`
5. **Extras**: copy what `files` matches plus README/LICENSE/CHANGELOG; fail if `files` lists a file the build compiled
6. **Declarations** (see below)
7. **Rewrite package.json**
8. **Bin files** made executable

## Key design decisions

- **What Node would run.** The only built-in transform is type stripping, as Node does it (strip-types, not Node's experimental `stripTypeScriptTypes`). What its stripping refuses (enum, namespace with values, parameter properties, ...) fails the build with Node's error; what strips fine but Node cannot run (decorators, accessor) is left as it is. Everything else is a loader's job.
- **File by file, one parse.** Each source file becomes one output file. One oxc-parser pass finds every reference; magic-string edits only the specifiers, so positions and the source map stay exact.
- **Output names keep the source's full name** (`hello.ts.js`), and declarations follow (`hello.ts.d.ts`). dral-bundle uses the exported `outputNameFor` for its vendor paths.
- **Loader modules, not inlining.** A file a loader turns into a module is written once, named by file and `type` (the `type` the loaders' resolve answers with, as Node keeps modules), and every import points at it without attributes.
- **ESM only.** CommonJS sources and CommonJS loader answers fail the build; `require()` is not followed.
- **Loader flags in `NODE_OPTIONS` fail the build.** `--import`, `--require` and `--loader` there belong to whoever runs the build, not to the package, and putting a package's transforms in `NODE_OPTIONS` is an easy mistake. Refusing them now keeps it possible to allow them later without breaking anyone; keep the refusal.
- **`#` imports stay `#` imports.** Only their extension changes, and the output `package.json` keeps `imports` (see REJECTED-FEATURES.md).
- **Computed paths are left alone.** An `import()` or `import.meta.resolve` of a computed path is not followed or changed.
- **Declarations use the project's tsconfig.** See below.

## Declarations

Every `.ts`/`.tsx`/`.mts` file is governed by its nearest `tsconfig.json` (its own folder, or the first one above it, never above the package root), so the per-folder `src/tsconfig.json` layout works. A file without one uses the default: `@dral/tsconfig/modern` (resolved from dral-build's own dependencies, so the package being built need not have it), as it is: JSX preserved, with its types from each file's `/** @jsxImportSource … */` pragma, and no import rewriting. JavaScript files get inferred declarations (`allowJs` is always on). tsc runs from the package's own `typescript` when it resolves one, otherwise dral-build's.

`tsc` runs once per tsconfig, on a temporary `tsconfig.dral-build-<uuid>.json` written next to it (and removed after). That file `extends` the project's tsconfig, lists exactly the discovered files, and overrides only where output goes: `noEmit: false`, `declaration`, `emitDeclarationOnly`, `outDir`/`declarationDir`, `rootDir` (the package), `noEmitOnError: false`, `composite: false`, `incremental: false`.

tsc names declarations after the source (`hello.d.ts`); declarations.ts renames them after the output (`hello.ts.d.ts`), files only imported for their types included. A `.d.ts` the package has itself keeps its name.

What fails the build and what does not:

- **Type errors** (diagnostics located in a source file) are printed as warnings. tsc still writes the declarations.
- **The project cannot be loaded** (a diagnostic located in a `.json` config, or not located at all): the build fails with tsc's messages.
- **A source file got no `.d.ts`**: the build fails, since `types` in the output `package.json` points at those files.
- **A declaration import points at no declarations in the package**: the build fails.

## Tests

```bash
pnpm test                                  # everything: test.ts plus test/*.test.ts
node --test test/toml.test.ts              # TOML cases only
pnpm typecheck                             # tsc on src/ and test/
pnpm format                                # prettier
```

Prefer a TOML case for new behaviour: `test/toml/<name>.toml` with `[tests.input]` and `[tests.output]` files (source maps are left out of the comparison, `.d.ts` files too unless the file sets `declarations = true`). Expected output is what Node would run: the source with types as spaces.

To update fixture snapshots after a change: run `pnpm test`, inspect the diff between `output/` and `expected/`, and if correct replace `expected/` with `output/`.

## Development

Written in TypeScript and run directly through Node's type stripping (Node 26 via the root `devEngines`). Imports between source files use `.ts` extensions.

```bash
pnpm install               # from the repo root
pnpm test
node src/cli.ts <path>     # run the CLI
```

## Dependencies

- **node-hooks-worker** -- runs the package's loader hooks in a worker, answers resolve and load
- **package-loaders** -- which `--import` loaders Node would apply to the package
- **strip-types** -- strips TypeScript types the way Node's strip mode does, with Node's errors
- **oxc-parser** -- finds references in code and declarations
- **magic-string**, **@jridgewell/remapping** -- edits by position, source maps
- **typescript** -- `.d.ts` generation via `tsc`
- **package-exports** -- `matchSubpath`, Node's pattern matching for `#imports`
- **glob** -- file discovery
- **esbuild** (devDependency) -- only for the JSX loader the tests use
