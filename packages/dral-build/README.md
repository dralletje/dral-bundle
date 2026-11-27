# @dral/build

Zero-config TypeScript/TSX compiler for distribution. Strips types, rewrites import paths, generates `.d.ts` files, and produces a ready-to-publish `out/` directory.

## CLI usage

```bash
dral-build                       # compile current directory to ./out
dral-build path/to/package       # compile a specific package
dral-build --out dist            # custom output directory
```

## Programmatic API

```typescript
import { build } from '@dral/build';

await build({
  packageDir: '/path/to/package',
  outDir: '/path/to/output',
});
```

`mapSpecifier(specifier, fromFile)` (optional) points imports outside the package somewhere else in the output: return the specifier to write, or `undefined` to leave it. It is asked about bare specifiers only (not relative or `#` ones), in the JavaScript and in the declarations; `fromFile` is the importing file's path in the package. A mapped import is not followed. dral-bundle uses it to point imports of vendored packages at `vendor/`.

## What it handles

- Strips TypeScript types via esbuild (file-by-file, no bundling)
- Rewrites `.ts`/`.tsx` import paths to `.js`, in the JavaScript (through esbuild) and in the declarations (through oxc-parser's syntax tree: imports, exports, `import()` types and `declare module` augmentations)
- Writes source maps with the source embedded; `sources` names it as if it sat next to its compiled file (`cli.ts` for `cli.js`), so nothing points outside the output
- Generates `.d.ts` declaration files via `tsc` (the package's own `typescript` when it resolves one, otherwise the one dral-build depends on), using each file's nearest `tsconfig.json`, or `@dral/tsconfig/modern` for a file without one. JavaScript gets inferred declarations, JSDoc included. Type errors are warnings; a tsconfig that cannot be loaded fails the build
- Ships the hand-written `.d.ts` files the declarations reach (through relative imports, `./x.js` meaning `./x.d.ts`, and `#imports`), following them into each other; a declaration import that points at no declarations in the package fails the build
- Rewrites `package.json` fields (`main`, `bin`, `exports`, `imports`, `module`, `types`) for output
- Preserves `"use client"` / `"use server"` directives
- Preserves shebangs and sets executable permissions on `bin` files
- Ships what the package uses: starts at `main`, `module`, `types`, `bin` and `exports`, and follows imports (relative and `#`) and `new URL` references. Nothing else is compiled or copied, except README, LICENSE and CHANGELOG
- `files` in `package.json` lists extra files, copied as they are; listing a file the build compiles fails the build. The output `package.json` has no `files`
- An `import()` of a computed path inside the package (`` `./locales/${name}.js` ``) fails the build
- Copies non-compilable files it reaches (`.json`, `.css`, etc.) as-is
- Follows `new URL("./file", import.meta.url)`; the file must be part of the build. Passed straight to `new Worker(…)` or `new SharedWorker(…)`, a `.ts`/`.tsx`/`.jsx` target is pointed at its compiled `.js`. Anywhere else the URL gets the file as it is, so a `.css` file is not processed, and a target the build compiles (`.ts`, `.js`, …) fails the build
- Applies the package's `--import` loaders during compilation (`register()` and `registerHooks()` alike), as `node --config-file` would: `nodeOptions.import` from `node.config.json` at the package root first (for a library or component with no command line to put a flag on), then the `--import` flags in package.json scripts. Each is a path or a package name, resolved from the package folder
- Fails when `NODE_OPTIONS` has `--import`, `--require`, `--loader` or `--experimental-loader`: those belong to whoever runs the build, not to the package
- ESM-only (requires `"type": "module"`)
- A failed build removes the output folder rather than leave half of one
