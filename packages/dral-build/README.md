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

## What it handles

- Strips TypeScript types via esbuild (file-by-file, no bundling)
- Rewrites `.ts`/`.tsx` import paths to `.js`
- Generates `.d.ts` declaration files via `tsc`, using each file's nearest `tsconfig.json`, or `@dral/tsconfig/modern` for a file without one. JavaScript gets inferred declarations, JSDoc included. Type errors are warnings; a tsconfig that cannot be loaded fails the build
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
