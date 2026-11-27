# AGENTS.md

## Project overview

`@dral/build` is a zero-config TypeScript/TSX compiler for distribution. It strips types via esbuild, rewrites import paths from `.ts`/`.tsx` to `.js`, generates `.d.ts` declaration files, and rewrites `package.json` for publishing. The CLI command is `dral-build`. Output goes to `out/` by default. ESM-only.

## Important files

```
src/
  index.ts                Main orchestrator. Exports build({ packageDir, outDir }) which runs the full pipeline.
  cli.ts                  CLI entry point. Parses --out flag and positional dir arg, calls build().
  discover.ts             File discovery. Globs the package dir, respects the "files" field.
  compile.ts              Per-file compilation via esbuild.build() with a resolve plugin that rewrites
                          .ts/.tsx imports to .js and marks everything external. Preserves directives.
  rewrite-imports.ts      Regex-based .ts/.tsx -> .js path rewriting for .d.ts files only.
  rewrite-package-json.ts Rewrites package.json fields (main, bin, exports, imports, module, types) for
                          output. Adds types condition to subpath exports. Strips devDependencies/scripts.
  declarations.ts         Runs tsc --emitDeclarationOnly, then calls rewrite-imports on generated .d.ts.
  bin-handler.ts          Adds shebangs if missing, chmod 755 on bin files.
  validate-output.ts      Validates all relative imports in output .js files resolve to real files.
                          Used at test time, not during the build itself.
  extract-loaders.ts      Parses --import flags from package.json scripts to find Node.js loader hooks.
                          Loaders are converted to esbuild plugins via node-esm-loader-to-esbuild.

tests/
  test.ts                 Snapshot-based integration tests using node:test. Builds each fixture, compares
                          output vs expected byte-for-byte, then validates all imports resolve.
  extract-loaders.test.ts Unit tests for extract-loaders.ts.

test-fixtures/
  .gitignore              Ignores */output/ directories.
  all-import-styles/      Every import/export style (static, dynamic, re-export, type-only, side-effect).
  basic/                  TS + TSX + bin + exports.
  circular-deps/          Circular imports between modules.
  complex-exports/        Nested conditional exports map.
  dynamic-imports/        Dynamic import() expressions.
  files-field/            Package with "files" field filtering.
  import-loader/          Package with --import loader hooks in scripts.
  json-imports/           Importing .json files.
  no-bin/                 Pure library, no bin field.
  node-builtins/          node: protocol imports (fs, path, crypto).
  package-imports/        package.json "imports" field (#utils subpath imports).
  peer-dependencies/      peerDependencies and peerDependenciesMeta passthrough.
  use-client-directive/   "use client" and "use server" directive preservation.
```

Each test fixture has `input/` (source package), `expected/` (known-good output), and `output/` (generated at test time, gitignored).

## Build pipeline (10 steps)

The build pipeline in `src/index.ts` runs in this order:

1. **Clean** -- `rm -rf outDir`
2. **Read** -- parse the source `package.json`
3. **Validate** -- error if `type` is not `"module"` (ESM-only)
4. **Discover** -- glob files, filter by `files` field if present
5. **Target** -- parse `engines.node` to determine esbuild target (e.g. `node18`, defaults to `esnext`)
6. **Extract loaders** -- scan package.json scripts for `--import` flags, convert to esbuild plugins
7. **Compile** -- `Promise.all` over all files, each runs `esbuild.build()` with `bundle: true` + a resolve plugin that rewrites `.ts`/`.tsx` to `.js` and marks everything `external`. Preserves `"use client"`/`"use server"` directives.
8. **Declarations** -- spawn `tsc --emitDeclarationOnly`, then regex-rewrite paths in generated `.d.ts` files
9. **Rewrite package.json** -- transform `main`, `bin`, `exports`, `imports`, `module`, `types` fields; add `types` condition to subpath exports; strip `devDependencies` and `scripts`
10. **Bin handling** -- add shebangs if missing, `chmod 755`

## Key design decisions

- **File-by-file compilation, no bundling.** Each source file becomes one output file. esbuild runs per-file with everything marked external.
- **Dual import rewriting.** JS output uses esbuild's resolve plugin (AST-based, in `compile.ts`). `.d.ts` output uses regex replacement (in `rewrite-imports.ts`, called from `declarations.ts`).
- **Directive preservation.** `"use client"` and `"use server"` directives are preserved in compiled output.
- **Shebang preservation.** Bin files get `#!/usr/bin/env node` added if missing, plus executable permissions.
- **ESM-only.** Build fails if `package.json` does not have `"type": "module"`.

## Tests

Run with Node.js built-in test runner:

```bash
node --test tests/test.ts                  # snapshot integration tests (14 fixtures)
node --test tests/extract-loaders.test.ts  # unit tests for extract-loaders
npm test                                   # runs: node --test tests/test.ts
```

Snapshot tests build each fixture's `input/` to `output/`, then compare `output/` against `expected/` byte-for-byte. Every fixture also runs import validation (all relative imports must resolve to real files).

To update snapshots after a change:

1. Run `npm test` -- the failing fixture will have its `output/` generated
2. Inspect the diff between `output/` and `expected/`
3. If correct: `rm -rf test-fixtures/<fixture>/expected && mv test-fixtures/<fixture>/output test-fixtures/<fixture>/expected`
4. Run `npm test` again to verify

To add a new fixture:

1. Create `test-fixtures/<name>/input/` with a `package.json` and source files
2. Run `npm test` -- it builds `input/` to `output/`
3. Inspect `output/`, if correct: `mv test-fixtures/<name>/output test-fixtures/<name>/expected`
4. Commit both `input/` and `expected/`

## Development

The project is written in TypeScript and runs directly via Node's type stripping. All imports between source files use `.ts` extensions (dogfooding).

```bash
npm install                # install dependencies
npm test                   # run all snapshot tests
node src/cli.ts <path>     # run CLI manually
```

## Dependencies

- **esbuild** -- file-by-file compilation and AST-based import resolution
- **glob** -- file discovery
- **node-esm-loader-to-esbuild** -- converts Node.js `--import` loader hooks to esbuild plugins
- **typescript** (devDependency) -- `.d.ts` generation via `tsc`
