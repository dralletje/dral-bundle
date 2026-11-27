# @dral/bundle

Workspace-aware bundler for pnpm monorepos that compiles a package and vendors its private workspace dependencies into a single publishable output.

## CLI

```
dral-bundle [dir] [--out dir]
```

- `dir` -- package directory to bundle (default: `.`)
- `--out dir` -- output directory (default: `<dir>/out`)

## Programmatic API

```ts
import { bundle } from '@dral/bundle';

const summary = await bundle({
  packageDir: '/path/to/package',
  outDir: '/path/to/output',
});

// summary.filesCompiled -- number of files compiled
// summary.vendoredPackages -- names of vendored workspace deps
// summary.outDir -- output directory path
```

## What it handles

- Discovers the pnpm workspace root and all workspace members
- Resolves transitive workspace dependencies (walks `dependencies`, not `devDependencies`)
- Vendors private workspace packages into `out/vendor/<name>/`
- Rewrites imports to use `#workspace/` subpath import aliases
- Merges external dependencies across vendored packages, picking the stricter compatible semver range
- Detects and reports incompatible version conflicts
- Falls back to plain compilation when no workspace dependencies exist
