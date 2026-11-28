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
├── .prettierrc           # per-package prettier config (defaults)
├── src/
│   ├── tsconfig.json     # TypeScript config for src/
│   ├── index.ts          # package entry point
│   └── incubator/        # standalone modules not yet their own package
└── test/
    ├── tsconfig.json     # TypeScript config for test/
    └── example.test.ts
```

## TypeScript

TypeScript is used **only for type checking** — there is no `tsc` build step. Code runs through Node's native type stripping or a bundler.

### Config layout

There is one tsconfig per directory. Editors use the nearest `tsconfig.json` above a file, so each file automatically gets the right config, without a solution root:

- **`src/tsconfig.json`** — Extends `@dral/tsconfig/modern` and `@dral/tsconfig/reasonable`. This is the "bare" config (`modern` already sets `noEmit: true`).

- **`test/tsconfig.json`** — Extends the same two bases plus `@tsconfig/node26/tsconfig.json` for Node.js-specific settings.

### Why two configs?

Source code (`src/`) should not assume a specific runtime — it gets the bare minimum (`modern` + `reasonable`). Tests (`test/`) run on Node.js, so they additionally get `@tsconfig/node26`, which provides `lib`, `target`, and `module` settings for Node 26. A package that is itself a Node tool (like the ones in `packages/`) extends `@tsconfig/node26` in `src/tsconfig.json` too.

### Running the type checker

```sh
pnpm typecheck
```

This runs `tsc` against both configs in sequence.

## Runtime and tools

Node, pnpm and TypeScript versions are set once, at the repo root: `packageManager` pins pnpm, `devEngines.runtime` makes pnpm install Node 26 and use it for every script, and `typescript` is a root devDependency. Packages list `typescript` too, so they still typecheck when extracted.

Versions of dependencies more than one package uses live in the `catalog` in `pnpm-workspace.yaml`; packages depend on them as `"catalog:"`, so they move together. A published package's `catalog:` dependencies are written out as their ranges by `@dral/bundle`.

## Incubator (`src/incubator/`)

The `src/incubator/` directory is for standalone modules that could eventually become their own package but haven't matured or earned that yet. They live here to avoid premature package extraction.

Import them using the `#incubator/*` subpath import:

```ts
import { something } from "#incubator/my-module.ts";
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

Each package has its own `.prettierrc` (Prettier's defaults: `{}`), and a `.prettierignore` when it has test data that must stay byte for byte as it is. This keeps formatting self-contained — a package can be moved or extracted without losing its formatting config.

```sh
pnpm format          # format all files
pnpm format:check    # check without writing
```

## Scripts

| Script         | Description                      |
| -------------- | -------------------------------- |
| `typecheck`    | Run `tsc` on src and test        |
| `test`         | Run the tests with `node --test` |
| `format`       | Format all files with Prettier   |
| `format:check` | Check formatting without writing |
