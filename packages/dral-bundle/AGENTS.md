# AGENTS.md -- @dral/bundle

## What this package does

`@dral/bundle` is a workspace-aware bundler for pnpm monorepos. It compiles a target package and vendors its private workspace dependencies into a single publishable package. When the target has no workspace dependencies, it falls back to `@dral/build` (dral-compile) directly.

The vendoring process compiles each private workspace dependency into `out/vendor/<name>/`, rewrites all bare imports of those packages to `#workspace/<name>` aliases, and updates the output `package.json` with an `imports` field that maps those aliases to the vendored entry points. External (non-workspace) dependencies are merged across all vendored packages using semver-aware logic that picks the stricter compatible range.

## Important files

| File | Role |
|---|---|
| `src/cli.ts` | CLI entry point. Parses `[dir]` and `--out` args, calls `bundle()`, prints summary. |
| `src/index.ts` | Main orchestrator. Exports `bundle({ packageDir, outDir })`. Coordinates the full pipeline: read package.json, check for workspace deps, discover workspace, resolve transitive deps, check version conflicts, compile with dral-compile, vendor private deps. Falls back to plain `build()` when no workspace deps exist. |
| `src/workspace.ts` | Workspace discovery. `findWorkspaceRoot()` walks up directories looking for `pnpm-workspace.yaml`. `discoverWorkspaceMembers()` parses the YAML, globs the patterns, reads each member's `package.json`, returns a `Map<name, WorkspaceMember>`. |
| `src/resolve-deps.ts` | Transitive dependency resolution. `resolveWorkspaceDeps()` walks `dependencies` (not devDependencies) recursively, collecting all `workspace:*` entries. Deduplicates via a visited set. Throws if a referenced workspace member is not found. |
| `src/version-check.ts` | Semver conflict detection and merging. `checkVersionConflicts()` collects all external deps from the target and workspace deps, checks pairwise compatibility with `semver.intersects()`, throws with a detailed message on conflict. `mergeExternalDeps()` merges compatible ranges by picking the stricter one via `semver.subset()`. |
| `src/vendor.ts` | Vendoring logic. `vendorDeps()` compiles each private workspace dep into `vendor/<name>/`, cleans up workspace references in vendored `package.json` files, rewrites all `.js` and `.d.ts` imports using regex to replace bare package specifiers with `#workspace/<name>` aliases, and rewrites the output `package.json` to remove vendored deps, add merged external deps, and add the `imports` field. |

## How tests work

Tests use the Node.js built-in test runner:

```
node --test tests/test.ts
```

### Snapshot-based fixture tests

Each fixture lives in `test-fixtures/<name>/` with this structure:

- `input/` -- the source workspace or package
- `expected/` -- the expected output (golden snapshot)
- `output/` -- generated at test time, compared against `expected/`
- `target` (optional file) -- contains a relative path from `input/` to the package to bundle. If absent, `input/` itself is the package.

The test runner discovers all fixtures that have both `input/` and `expected/` directories, runs `bundle()`, then does a recursive byte-for-byte comparison of `output/` against `expected/`.

**Snapshot fixtures:**

| Fixture | What it tests |
|---|---|
| `basic-workspace` | Single private workspace dep vendored, imports rewritten to `#workspace/` |
| `no-workspace-deps` | No workspace deps, falls back to plain dral-compile |
| `transitive-deps` | Transitive workspace deps (app -> middleware -> core), both vendored |
| `shared-external-deps` | External deps with compatible versions merged to stricter range |

### Error condition tests

These fixtures have only `input/` (no `expected/`). The tests assert that `bundle()` throws with specific error messages.

| Fixture | What it tests |
|---|---|
| `missing-workspace-member` | Workspace dep references a package not found in workspace members |
| `package-not-in-workspace` | Target package itself is not listed in `pnpm-workspace.yaml` |
| `version-conflict` | External deps across packages have incompatible semver ranges |

## Key design decisions

- **Modular architecture**: Each concern (workspace discovery, dep resolution, version checking, vendoring) is in its own module with clear interfaces.
- **Graceful fallback**: When no `workspace:` dependencies exist, `bundle()` delegates directly to `@dral/build` with no extra work.
- **Only `dependencies` are walked**: `devDependencies` are ignored during transitive resolution since vendored packages are runtime dependencies.
- **Only private packages are vendored**: Non-private workspace deps are kept as regular dependencies with `^<version>` specifiers. They are trusted to be on a registry: nothing checks that the version is published, on purpose.
- **`#workspace/` import aliases**: Vendored imports use Node.js subpath imports (`#workspace/<name>`) mapped in the output `package.json`'s `imports` field, avoiding fragile relative paths.
- **Semver-aware merging**: When multiple packages depend on the same external package with compatible ranges, the stricter range is used. Incompatible ranges cause a hard error.
