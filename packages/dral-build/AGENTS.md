# AGENTS.md

## Project overview

`@dral/build` is a zero-config TypeScript/TSX compiler for distribution. It strips types via esbuild, rewrites import paths from `.ts`/`.tsx` to `.js`, generates `.d.ts` declaration files, and rewrites `package.json` for publishing. The CLI command is `dral-build`. Output goes to `out/` by default. ESM-only.

## Important files

```
src/
  index.ts                Main orchestrator. Exports build({ packageDir, outDir }) which runs the full pipeline.
  cli.ts                  CLI entry point. Parses --out flag and positional dir arg, calls build().
  reach.ts                Entry points from package.json (main, module, types, bin, exports with patterns),
                          resolving import specifiers (relative, #imports) to package files, and the
                          exists / inside-the-package / not-a-folder check.
  discover.ts             Extra files: what "files" matches, plus README/LICENSE/CHANGELOG.
  compile.ts              Per-file compilation via esbuild.build() with a resolve plugin that rewrites
                          .ts/.tsx imports to .js and marks everything external. Preserves directives.
                          Returns the package files the file references, for the build to follow.
  rewrite-imports.ts      Regex-based .ts/.tsx -> .js path rewriting for .d.ts files only.
  rewrite-package-json.ts Rewrites package.json fields (main, bin, exports, imports, module, types) for
                          output. Adds types condition to subpath exports. Strips devDependencies/scripts.
  url-references.ts       Finds new URL("./x", import.meta.url) in compiled JS (oxc-parser) and returns the
                          targets. Also checkDynamicImports: a computed import() path inside the package
                          fails (checked on the source, since esbuild would bundle the glob). Straight inside new Worker/SharedWorker, .ts/.tsx/.jsx
                          targets are pointed at their compiled .js (Node will not strip types inside
                          node_modules). Elsewhere the file is an asset, and a compiled target fails.
  declarations.ts         Calls the incubator module below, then rewrite-imports on generated .d.ts.
  incubator/
    project-declarations.ts  Standalone: tsc per nearest tsconfig.json (see Declarations below).
                          Imported as #incubator/project-declarations.ts; a candidate for its own
                          package once something besides dral-build needs it.
  bin-handler.ts          Adds shebangs if missing, chmod 755 on bin files.
  validate-output.ts      Validates all relative imports in output .js files resolve to real files.
                          Used at test time, not during the build itself.
  extract-loaders.ts      Parses --import flags from package.json scripts to find Node.js loader hooks.
                          Loaders are converted to esbuild plugins via node-esm-loader-to-esbuild.
  node-config.ts          nodeOptions.import from node.config.json at the package root. Applied before
                          the scripts' --import flags, in one chain, as node --config-file does. The
                          versioned "configs" form, require and experimental-loader fail the build
                          (not supported yet). Loader flags in NODE_OPTIONS fail the build
                          (loaderFlagsIn in extract-loaders.ts).

tests/
  test.ts                 Snapshot tests over test-fixtures/: builds each fixture, compares output vs
                          expected byte-for-byte, then validates all imports resolve.
  toml.test.ts            Runs every tests/toml/*.toml case through build() with @dral/toml-tests.
  toml/*.toml             Small cases written inline: input files and expected output files.
  extract-loaders.test.ts Unit tests for extract-loaders.ts.

test-fixtures/            Cases too big for TOML, or that need source maps and real files.
  .gitignore              Ignores */output/ directories.
  all-import-styles/      Every import/export style (static, dynamic, re-export, type-only, side-effect).
  basic/                  TS + TSX + bin + exports.
  complex-exports/        Nested conditional exports map.
  import-loader/          Package with --import loader hooks in scripts.
  jsx/                    JSX with the automatic runtime.
```

Each test fixture has `input/` (source package), `expected/` (known-good output), and `output/` (generated at test time, gitignored).

## Build pipeline

The build pipeline in `src/index.ts` runs in this order:

1. **Clean** -- `rm -rf outDir`
2. **Read** -- parse the source `package.json`
3. **Validate** -- error if `type` is not `"module"` (ESM-only)
4. **Target** -- parse `engines.node` to determine esbuild target (e.g. `node18`, defaults to `esnext`)
5. **Extract loaders** -- scan package.json scripts for `--import` flags, convert to esbuild plugins
6. **Compile what the entry points reach** -- breadth-first from `main`/`module`/`types`/`bin`/`exports`: each round compiles its files in parallel (`esbuild.build()` with `bundle: true` + a resolve plugin that rewrites `.ts`/`.tsx` to `.js` and marks everything `external`; directives preserved), and the files they import or `new URL` become the next round. Non-code files are copied as-is.
7. **Extras** -- copy what `files` matches plus README/LICENSE/CHANGELOG as-is; fail if `files` lists a file the build compiled
8. **Declarations** -- run `tsc` with the project's own tsconfig (see Declarations below), then regex-rewrite paths in generated `.d.ts` files
9. **Rewrite package.json** -- transform `main`, `bin`, `exports`, `imports`, `module`, `types` fields; add `types` condition to subpath exports; strip `devDependencies`, `scripts` and `files`
10. **Bin handling** -- add shebangs if missing, `chmod 755`

## Key design decisions

- **File-by-file compilation, no bundling.** Each source file becomes one output file. esbuild runs per-file with everything marked external.
- **Dual import rewriting.** JS output uses esbuild's resolve plugin (AST-based, in `compile.ts`). `.d.ts` output uses regex replacement (in `rewrite-imports.ts`, called from `declarations.ts`).
- **Directive preservation.** `"use client"` and `"use server"` directives are preserved in compiled output.
- **Shebang preservation.** Bin files get `#!/usr/bin/env node` added if missing, plus executable permissions.
- **ESM-only.** Build fails if `package.json` does not have `"type": "module"`.
- **Declarations use the project's tsconfig.** See below.

## Declarations

Every `.ts`/`.tsx` file is governed by its nearest `tsconfig.json` (its own folder, or the first one above it, never above the package root), so the per-folder `src/tsconfig.json` layout works. A file without one uses the default: `@dral/tsconfig/modern` (resolved from dral-build's own dependencies, so the package being built need not have it), plus `jsx: "react-jsx"` and `rewriteRelativeImportExtensions: false`. JavaScript files get inferred declarations (`allowJs` is always on), `.mjs`/`.cjs` get `.d.mts`/`.d.cts`.

`tsc` runs once per tsconfig, on a temporary `tsconfig.dral-build-<uuid>.json` written next to it (and removed after). That file `extends` the project's tsconfig, lists exactly the discovered files, and overrides only where output goes: `noEmit: false`, `declaration`, `emitDeclarationOnly`, `outDir`/`declarationDir`, `rootDir` (the package), `noEmitOnError: false`, `composite: false`, `incremental: false`. Living next to the real tsconfig keeps relative paths, `${configDir}` and `@types` lookup the same as for the project itself.

What fails the build and what does not:

- **Type errors** (diagnostics located in a source file) are printed as warnings. tsc still writes the declarations.
- **The project cannot be loaded** (a diagnostic located in a `.json` config, or not located at all): an unreadable or invalid tsconfig, an `extends` that does not exist, an unknown option, a type library from `types` that is not installed, a listed file that is missing. The build fails with tsc's messages.
- **A source file got no `.d.ts`**, or `tsc` is not installed: the build fails, since `types` in the output `package.json` points at those files.

## Tests

Run with Node.js built-in test runner:

```bash
pnpm test                                  # everything: test.ts plus tests/*.test.ts
node --test tests/test.ts                  # snapshot fixtures only
node --test tests/toml.test.ts             # TOML cases only
pnpm typecheck                             # tsc on src/ and tests/
```

Prefer a TOML case for new behaviour: add a `tests/toml/<name>.toml` with `[tests.input]` (including a `tsconfig.json` when there are `.ts` files) and `[tests.output]` files (source maps are left out of the comparison, `.d.ts` files too unless the case asks for declarations).

Snapshot tests build each fixture's `input/` to `output/`, then compare `output/` against `expected/` byte-for-byte. Every fixture also runs import validation (all relative imports must resolve to real files).

To update snapshots after a change:

1. Run `pnpm test` -- the failing fixture will have its `output/` generated
2. Inspect the diff between `output/` and `expected/`
3. If correct: `rm -rf test-fixtures/<fixture>/expected && mv test-fixtures/<fixture>/output test-fixtures/<fixture>/expected`
4. Run `pnpm test` again to verify

To add a new fixture:

1. Create `test-fixtures/<name>/input/` with a `package.json` and source files
2. Run `pnpm test` -- it builds `input/` to `output/`
3. Inspect `output/`, if correct: `mv test-fixtures/<name>/output test-fixtures/<name>/expected`
4. Commit both `input/` and `expected/`

## Development

The project is written in TypeScript and runs directly via Node's type stripping (Node 26, which pnpm installs from the root `devEngines`). All imports between source files use `.ts` extensions (dogfooding). Type checking uses `@dral/tsconfig` (`src/tsconfig.json`, `tests/tsconfig.json`).

```bash
pnpm install               # from the repo root
pnpm test                  # run all tests
node src/cli.ts <path>     # run CLI manually
```

## Dependencies

- **esbuild** -- file-by-file compilation and AST-based import resolution
- **glob** -- file discovery
- **oxc-parser** -- parses compiled JS to find `new URL(…, import.meta.url)` references
- **node-esm-loader-to-esbuild** -- converts Node.js `--import` loader hooks to esbuild plugins
- **typescript** (devDependency) -- `.d.ts` generation via `tsc`
