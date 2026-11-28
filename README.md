# dral-bundle


[![Written by AI](https://img.shields.io/badge/Written%20by-AI%20Only-blue)](#written-by-ai)

## Mission

Write TypeScript the way Node runs it, and publish exactly that. No bundler config, no build step to learn: if `node src/main.ts` works, `dral-bundle` turns the package into one self-contained folder you can `npm publish`, or copy anywhere, `npm install` and run.

The output is what Node itself would run: your code with its types stripped, your own `--import` loaders applied, and nothing else. Private workspace packages you depend on come along in `vendor/`.

## Usage

```bash
npx @dral/bundle            # bundle the package in . into ./out
npx @dral/bundle path/to/package --out dist
```

Needs Node 26 or newer, and a pnpm workspace.

## Rules

What your code must look like and what ends up in the folder: see the [`@dral/bundle` README](packages/dral-bundle/README.md).

## Packages

- [`@dral/bundle`](packages/dral-bundle): the CLI, bundles a package with its private workspace dependencies
- [`@dral/build`](packages/dral-build): compiles one package to `out/`
- [`package-exports`](packages/package-exports), [`package-loaders`](packages/package-loaders), [`workspace-plan`](packages/workspace-plan), [`jsx-transform`](packages/jsx-transform), [`node-hooks-worker`](packages/node-hooks-worker), [`strip-types`](packages/strip-types), [`package-json`](packages/package-json): the pieces they are built from
- [`directory-snapshot`](packages/directory-snapshot): compares a folder to an expected one, for the snapshot tests

## Written by AI

This whole project, except this section, is written by an LLM. I don't look at the code, only at the tests. I don't think that is the future of all coding, but I do think it is the future of "do one thing and do it well" type libraries.
