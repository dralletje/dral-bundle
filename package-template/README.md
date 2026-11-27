# package-template

> This README documents the template itself. It is **not** part of the template — do not copy it into new packages.

## What is this?

This is the canonical template for creating new packages in this monorepo. Every package under `packages/` should start as a copy of this template (minus this README).

## Philosophy

Each package should function as an **independent module**. Configuration files live inside the package, not at the monorepo root. The only shared files are:

- `pnpm-lock.yaml` (root) — single lockfile for the whole monorepo, managed by pnpm
- `.gitignore` (root) — repo-wide ignores

Everything else — TypeScript config, Prettier config, dependencies — is per-package.

## Creating a new package

```sh
cp -r package-template packages/my-package
rm packages/my-package/README.md  # this file is not part of the template
```

Then edit `packages/my-package/package.json`:
- Change `"name"` to your package name
- Adjust `"private"` if the package should be publishable

## Structure

```
my-package/
├── package.json          # dependencies, scripts, imports
├── .prettierrc           # per-package prettier config
├── tsconfig.json         # solution root (for editor support)
├── tsconfig.src.json     # TypeScript config for src/
├── tsconfig.test.json    # TypeScript config for test/
├── src/
│   ├── index.ts          # package entry point
│   └── incubator/        # standalone modules not yet their own package
└── test/
    └── example.test.ts
```

## TypeScript

TypeScript is used **only for type checking** — there is no `tsc` build step. Code runs through Node's native type stripping or a bundler.

### Config layout

There are three tsconfig files, forming a solution-style setup so the editor applies the right config to each file automatically:

- **`tsconfig.json`** — Solution root. Has `"files": []` and `"references"` pointing to the two sub-configs. This is what the editor picks up. It does not compile anything itself.

- **`tsconfig.src.json`** — Covers `src/`. Extends `@dral/tsconfig/modern` and `@dral/tsconfig/reasonable`. This is the "bare" config with `noEmit: true`.

- **`tsconfig.test.json`** — Covers `src/` and `test/`. Extends the same two bases plus `@tsconfig/node24/tsconfig.json` for Node.js-specific types and settings. Also `noEmit: true`.

### Why two configs?

Source code (`src/`) should not assume a specific runtime — it gets the bare minimum (`modern` + `reasonable`). Tests (`test/`) run on Node.js, so they additionally get `@tsconfig/node24` which provides `lib`, `target`, and `module` settings appropriate for Node 24.

### Running the type checker

```sh
pnpm typecheck
```

This runs `tsc --noEmit` against both configs in sequence.

## Incubator (`src/incubator/`)

The `src/incubator/` directory is for standalone modules that could eventually become their own package but haven't matured or earned that yet. They live here to avoid premature package extraction.

Import them using the `#incubator/*` subpath import:

```ts
import { something } from "#incubator/my-module.ts"
```

This uses Node's [subpath imports](https://nodejs.org/api/packages.html#subpath-imports) via the `"imports"` field in `package.json`:

```json
{
  "imports": {
    "#incubator/*": "./src/incubator/*"
  }
}
```

When a module in `incubator/` is stable and reused across packages, extract it into its own package under `packages/`.

## Prettier

Each package has its own `.prettierrc`. This keeps formatting self-contained — a package can be moved or extracted without losing its formatting config.

```sh
pnpm format          # format all files
pnpm format:check    # check without writing
```

## Scripts

| Script         | Description                          |
|----------------|--------------------------------------|
| `typecheck`    | Run `tsc --noEmit` on src and test   |
| `format`       | Format all files with Prettier       |
| `format:check` | Check formatting without writing     |
