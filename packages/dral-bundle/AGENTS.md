# AGENTS.md -- @dral/bundle

## What this package does

`@dral/bundle` turns a package in a pnpm workspace into one self-contained, publishable folder. It compiles the package with `@dral/build`, compiles every private workspace package it reaches into `out/vendor/<name>/`, points imports of those packages there, and writes a `package.json` that depends on what they need instead. A package without `workspace:` dependencies is just `build()`.

It also ships `@dral/bundle/jsx-loader`, a JSX loader for packages that use JSX.

The README lists the behaviour in detail; this file is about the code.

## Important files

```
src/
  index.ts              bundle({ packageDir, outDir }): planWorkspace(), then build() for the package and
                        for each vendored package, then the output package.json from the plan.
  vendored-imports.ts   vendoredImports(outputFolder, vendored): the mapSpecifier passed to build(). A bare
                        import of a vendored package becomes a relative path to the compiled file it
                        resolves to in vendor/<name>/, through that package's own "exports" (or "main").
  cli.ts                CLI entry point: [dir], --out, --help, --version; prints a summary.
  jsx-loader.ts         registerHooks() loader: .jsx/.tsx get only their JSX transformed (jsx-transform);
                        a .tsx stays module-typescript for Node to strip.

test/
  test.ts                   Snapshot fixtures (input/ + expected/, with directory-snapshot) and the error fixtures.
  vendored-imports.test.ts  Runs the bundled vendored-imports fixture with Node: every import resolves.
  jsx-loader.test.ts        The loader through bundle(), under node --import, and after another loader.
```

## Workspace packages it uses

- **@dral/build** -- compiles each package; `mapSpecifier` and `outputNameFor` come from it
- **workspace-plan** -- `planWorkspace(packageDir)`: finds the workspace, walks `dependencies` transitively through private packages (vendored; a public one is a dependency, as pnpm publishes it), resolves `catalog:`, merges `dependencies`, `peerDependencies` and `optionalDependencies` to the narrowest range, and throws on everything that cannot be bundled. Writes nothing.
- **package-exports** -- `resolvePackageExport`: what a vendored package's `exports` give for a subpath
- **jsx-transform** -- the JSX transform behind `jsx-loader`

## Pipeline

`src/index.ts`, in order:

1. **Plan**: `planWorkspace()`. `standalone` (no `workspace:` or `catalog:` in dependencies, peer or optional dependencies): return `build()`'s result
2. **The package**: `build()` into `outDir`, with `vendoredImports('', vendored)`. First, since `build()` empties `outDir`
3. **Each vendored package**: `build()` into `outDir/vendor/<name>/`, with `vendoredImports('vendor/<name>', vendored)`, so vendored packages importing each other also get relative paths. Its `package.json` stays (it gives its files `"type"` and its own `"imports"`), without `dependencies`, `peerDependencies`, `peerDependenciesMeta` and `optionalDependencies` (the bundle's package.json has them). A failure removes `outDir`
4. **Output package.json**: `dependencies` from the plan; `peerDependencies`, `peerDependenciesMeta` and `optionalDependencies` only when not empty

## How tests work

```bash
pnpm test                 # test/test.ts plus test/*.test.ts
pnpm typecheck
pnpm format
```

Each fixture lives in `test-fixtures/<name>/`:

- `input/` -- the source workspace or package
- `input/target` (optional file) -- the package to bundle, as a path relative to `input/`. Without it, `input/` is the package
- `expected/` -- the expected output (snapshot), source maps included
- `output/` -- generated at test time

`test/test.ts` bundles every fixture with both `input/` and `expected/` and compares `output/` to `expected/` byte for byte. To update the snapshots after a change: run `pnpm test`, check the diff between `output/` and `expected/`, and if it is right replace `expected/` with `output/`.

| Fixture                    | What it tests                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `basic-workspace`          | One private workspace package vendored, its import pointed at `vendor/`                                                                                              |
| `no-workspace-deps`        | No workspace dependencies: plain `build()`                                                                                                                           |
| `transitive-deps`          | app -> middleware -> core, both vendored                                                                                                                             |
| `shared-external-deps`     | Compatible external ranges merged to the stricter one                                                                                                                |
| `vendored-imports`         | Run by `vendored-imports.test.ts`: a vendored package's root and subpath exports, one vendored package importing another's subpath, and one using its own `#imports` |
| `missing-workspace-member` | Error: a workspace dependency that is not in the workspace                                                                                                           |
| `package-not-in-workspace` | Error: the package is not listed in `pnpm-workspace.yaml`                                                                                                            |
| `version-conflict`         | Error: external ranges that do not overlap                                                                                                                           |

## Key design decisions

- **Small packages, not modules.** Planning (workspace-plan) and export resolution (package-exports) are their own workspace packages with narrow APIs; this package only puts them together with `@dral/build`.
- **Only `dependencies` are walked**: `devDependencies` are not part of the published package.
- **Only private packages are vendored**: Non-private workspace deps are kept as regular dependencies, with the range pnpm would publish (`workspace:*`: the exact version). They are trusted to be on a registry: nothing checks that the version is published, on purpose, and what they depend on is not followed.
- **Vendored imports become relative paths**, through the vendored package's own `exports` (or `main`), resolved at build time. A deep import into a package without `exports` fails: `@dral/build` ships only what `exports`/`main` reach. A vendored package's own `#` imports stay `#` imports, through its kept `package.json`.
- **Semver-aware merging**: When several packages depend on the same package, the range within all the others is used. When there is none (no overlap, or only a partial one, or different non-semver specifiers), the bundle fails rather than guess.
- **A failed bundle leaves no output**, as a failed `build()` does.
