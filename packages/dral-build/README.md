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
- Generates `.d.ts` declaration files via `tsc`, using each file's nearest `tsconfig.json` (required). Type errors are warnings; a tsconfig that cannot be loaded fails the build
- Rewrites `package.json` fields (`main`, `bin`, `exports`, `imports`, `module`, `types`) for output
- Preserves `"use client"` / `"use server"` directives
- Preserves shebangs and sets executable permissions on `bin` files
- Respects the `files` field in `package.json`
- Copies non-compilable files (`.json`, `.css`, etc.) as-is
- Detects `--import` loader hooks in scripts and applies them during compilation
- ESM-only (requires `"type": "module"`)
