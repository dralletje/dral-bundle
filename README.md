# dral-bundle

> **Disclaimer:** this whole project is written by an LLM. I don't ever look at the code. It works for me; use it at your own risk.

## Mission

Write TypeScript the way Node runs it, and publish exactly that. No bundler config, no build step to learn: if `node src/main.ts` works, `dral-bundle` turns the package into one self-contained folder you can `npm publish`, or copy anywhere, `npm install` and run.

The output is what Node itself would run: your code with its types stripped, your own `--import` loaders applied, and nothing else. Private workspace packages you depend on come along in `vendor/`.

## Usage

```bash
npx @dral/bundle            # bundle the package in . into ./out
npx @dral/bundle path/to/package --out dist
```

Needs Node 24 or newer, and a pnpm workspace.

## Rules

How to get things into the bundle, compactly:

- **Write TypeScript Node can strip.** No `enum`, value `namespace`s, parameter properties or `<T>x` casts. Use `import type` for type-only names.
- **ESM only.** `"type": "module"`, no `.cjs`/`.cts`.
- **Entry points come from `package.json`:** `main`, `exports`, `bin`, `types`. Whatever they reach through imports ships; nothing else does.
- **Other files:** point at them with `new URL('./file.json', import.meta.url)` (copied raw) or `import.meta.resolve('./file.ts')` (compiled).
- **Workers:** `new Worker(new URL('./worker.ts', import.meta.url))` gets compiled like an import.
- **Computed paths** (`` import(`./locales/${x}.js`) ``) are not followed: list those files in `files`.
- **JSX, YAML, anything Node can't run itself:** use a loader with `--import`, in `node.config.json` (`nodeOptions.import`) or your package.json scripts. The bundle applies it the same way Node does. For JSX: `@dral/bundle/jsx-loader`, plus a `/** @jsxImportSource react */` pragma.
- **Workspace dependencies:** private ones are vendored, public ones become `^version` dependencies.

More detail in the [`@dral/bundle` README](packages/dral-bundle/README.md).

## Packages

- [`@dral/bundle`](packages/dral-bundle): the CLI, bundles a package with its private workspace dependencies
- [`@dral/build`](packages/dral-build): compiles one package to `out/`
- [`package-exports`](packages/package-exports), [`package-loaders`](packages/package-loaders), [`workspace-plan`](packages/workspace-plan), [`jsx-transform`](packages/jsx-transform), [`node-hooks-worker`](packages/node-hooks-worker), [`strip-types`](packages/strip-types), [`package-json`](packages/package-json): the pieces they are built from
