# @dral/bundle

Turns a package in a pnpm workspace into one self-contained folder: `npm publish` it, or copy it anywhere, `npm install` and run it. Nothing outside the folder is needed.

The output is what Node itself would run: your TypeScript with its types stripped, your own loaders applied, nothing else.

## Usage

```bash
npx @dral/bundle [dir] [--out dir]    # dir defaults to ., --out to <dir>/out
```

Also `--help` and `--version`. Needs Node 26 or newer. The output folder is emptied first, so it may not be the package folder or a folder above it.

```ts
import { bundle } from "@dral/bundle";

const { filesCompiled, vendoredPackages } = await bundle({
  packageDir: "/path/to/package",
  outDir: "/path/to/output",
});
```

## What your code must look like

- **Types only, as Node strips them.** `enum`, `namespace` with values, parameter properties, `import x = require()`, `export =` and `<T>x` casts fail the bundle with Node's error. Decorators and `accessor` fields are left as they are, so they fail when run
- **`import type` for type-only names**, as in Node: otherwise the output imports a binding that does not exist
- **JSX, decorators or an older syntax target come from a loader** (see Loaders); `@dral/bundle/jsx-loader` handles JSX
- **ESM only:** `"type": "module"`; `.cjs`/`.cts` files fail the bundle

Output files keep the source's full name: `hello.ts` becomes `hello.ts.js` with `hello.ts.d.ts` next to it. Imports and `package.json` paths are rewritten to match.

## What ends up in the folder

- What `main`, `module`, `types`, `bin` and `exports` reach, following imports, `import.meta.resolve` and `new URL(…, import.meta.url)`; plus README, LICENSE, CHANGELOG and whatever `files` lists. Nothing else
- Files that are not code (`.json`, `.css`, …) as they are. A `new URL` passed straight to `new Worker` is compiled like an import; any other `new URL` gets the file as it is
- A computed path (``import(`./locales/${name}.js`)``) is left alone and not followed: list what it loads in `files`
- `.d.ts` files from `tsc`, using each file's nearest `tsconfig.json` (type errors are warnings), and source maps
- **Private workspace packages** you depend on (`dependencies`, transitively), compiled the same way into `vendor/<name>/`, with your imports of them (`lib`, `lib/greet`) pointing there through their own `exports`. A deep import into one without `exports` fails
- **Public workspace packages** as dependencies, as pnpm publishes them: `workspace:*` as the exact version, `workspace:^` and `workspace:~` as `^<version>` and `~<version>`. What they depend on is theirs, installed from the registry with them
- `catalog:` dependencies as the range in `pnpm-workspace.yaml`
- External `dependencies`, `peerDependencies` and `optionalDependencies` of everything bundled, merged to the narrowest range: one range must be within all the others (or, for one that is not semver, the same text), else the bundle fails. No `workspace:` or `catalog:` is left. A private workspace package as a peer or optional dependency fails: it cannot be installed next to the bundle

A failed bundle leaves no output folder.

## Loaders

Your package's `--import` loaders apply as Node applies them: `nodeOptions.import` in `node.config.json` first, then `--import` flags in package.json scripts. List a loader in `node.config.json` and both the bundle and `node` use it.

A file Node cannot run as it is (a `.txt`, a `.yaml`) that a loader turns into a module becomes its own module in the output: `data.yaml.js`, or `data.yaml.text.js` for `with { type: "text" }`.

### JSX: `@dral/bundle/jsx-loader`

Transforms only the JSX in `.jsx` and `.tsx` files (automatic runtime) and leaves the TypeScript to be stripped as usual:

```json
{ "nodeOptions": { "import": ["@dral/bundle/jsx-loader"] } }
```

```bash
node --import @dral/bundle/jsx-loader src/main.ts
```

Say which JSX a file uses at its top, and the loader and TypeScript both take it from there:

```tsx
/** @jsxImportSource react */

export const Greeting = ({ name }: { name: string }) => <p>Hello {name}</p>;
```

`preact`, `hono/jsx` or any other `jsx-runtime` works the same way. A file without the pragma gets `react/jsx-runtime`.
