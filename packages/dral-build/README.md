# @dral/build

Compiles a TypeScript package for publishing by writing what Node itself would run: types stripped (with Node's own type stripping), the package's own loaders applied, nothing else. Import paths are rewritten, `.d.ts` files generated, and `package.json` updated, into a ready-to-publish `out/`.

## Usage

```bash
dral-build                       # compile the current directory to ./out
dral-build path/to/package       # compile a specific package
dral-build --out dist            # custom output directory
```

```ts
import { build } from '@dral/build';

await build({ packageDir: '/path/to/package', outDir: '/path/to/output' });
```

`mapSpecifier(specifier, fromFile)` (optional) points bare imports elsewhere: return the specifier to write, or `undefined` to leave it. A mapped import is not followed. dral-bundle uses it to point imports of vendored packages at `vendor/`.

## What your code must look like

- **Types only, as Node strips them.** `enum`, `namespace` with values, parameter properties, `import x = require()`, `export =` and `<T>x` casts fail the build with Node's error. Decorators and `accessor` fields are left as they are, so they fail when run
- **`import type` for type-only names**, as in Node: otherwise the output imports a binding that does not exist
- **JSX, decorators or an older syntax target come from a loader** (see Loaders). `@dral/bundle/jsx-loader` handles JSX
- **ESM only:** `"type": "module"`; `.cjs`/`.cts` files fail the build

Output files keep the source's full name: `hello.ts` becomes `hello.ts.js` with `hello.ts.d.ts` next to it, `view.tsx` becomes `view.tsx.js`. Imports are rewritten to match (`./x.ts` to `./x.ts.js`, `#utils/x.ts` to `#utils/x.ts.js`), in the code and the declarations. `.js` and `.mjs` keep their names.

## What ships

- What `main`, `module`, `types`, `bin` and `exports` reach, following imports, `import.meta.resolve` and `new URL(…, import.meta.url)`. Plus README, LICENSE and CHANGELOG, and what `files` lists (copied as is; listing a file the build compiles fails)
- Files that are not code (`.json`, `.css`, …) are copied as they are
- A `new URL` passed straight to `new Worker`/`new SharedWorker` is compiled like an import; any other `new URL` gets the file as it is, so one pointing at code fails
- A computed path (`` import(`./locales/${name}.js`) ``) is left alone and not followed
- Source maps with the source embedded, pointing nowhere outside the output, linked from each `.js` with a `sourceMappingURL` comment
- Shebangs and `"use client"` are kept; `bin` files get `#!/usr/bin/env node` when they have no shebang, and become executable
- `package.json` paths rewritten, `types` conditions added to `exports` (and `types` from `main`), `devDependencies`, `scripts` and `files` dropped. `imports` is kept, so `#` imports stay `#` imports

A failed build leaves no output folder.

## Loaders

The package's `--import` loaders apply as Node applies them: `nodeOptions.import` in `node.config.json` first, then `--import` flags in package.json scripts. Every file is loaded through them.

A file Node cannot run as it is (a `.txt`, a `.yaml`) that a loader turns into a module is written once as its own module, named by file and `type` attribute: `data.yaml.js`, or `data.yaml.text.js` for `with { type: "text" }`. Imports point at it, without their attributes.

Loader flags in `NODE_OPTIONS` fail the build: they belong to whoever runs it, not to the package.

## Declarations

- `tsc` per file's nearest `tsconfig.json` (or `@dral/tsconfig/modern`), with the package's own `typescript` if it has one. JavaScript gets inferred declarations
- Type errors are warnings; a tsconfig that cannot be loaded fails the build
- Hand-written `.d.ts` files the declarations import are shipped too; an import pointing at no declarations fails

## Not supported yet

- A loader resolving to a URL with a query or fragment, or to something that is not a file
- A query or fragment on an import of a file a loader makes a module of
- `require()` (not followed)
