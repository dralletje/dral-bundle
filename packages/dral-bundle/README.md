# @dral/bundle

Workspace-aware bundler for pnpm monorepos that compiles a package and vendors its private workspace dependencies into a single publishable output.

## CLI

```
npx @dral/bundle [dir] [--out dir]
```

- `dir` -- package directory to bundle (default: `.`)
- `--out dir` -- output directory (default: `<dir>/out`)
- `--help`, `--version`

Needs Node 24 or newer. The output folder is self-contained: `npm publish` it, or copy it anywhere, `npm install` and run it. A failed bundle leaves no output folder.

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

dral-bundle puts three packages together:

- [`workspace-plan`](../workspace-plan) decides what goes in: the private workspace packages the package reaches (through `dependencies`, transitively), and the `dependencies`, `peerDependencies` (with `peerDependenciesMeta`) and `optionalDependencies` of the published package.json (external ones merged to the stricter semver range, conflicts reported; public workspace packages as `^<version>`), so no `workspace:` is left
- [`@dral/build`](../dral-build) compiles the package into `out/`, and each private workspace package into `out/vendor/<name>/`
- [`package-exports`](../package-exports) resolves each import of a vendored package (`lib`, `lib/greet`) through that package's own `exports` (or `main`), and dral-build writes it as a relative path to the compiled file, in the JavaScript and in the declarations

Each vendored package keeps its own package.json (for `"type"` and its own `#imports`), without `dependencies`: those are installed through the bundle's package.json.

- A deep import into a vendored package without `exports` (`lib/src/x.ts`) fails: only what `exports` or `main` reach is compiled
- Without workspace dependencies it is a plain `@dral/build` build
