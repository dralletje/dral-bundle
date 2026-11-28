# package-loaders

Which `--import` loaders Node would apply to a package's code, read from the package itself.

```ts
import { packageImports, loaderFlagsIn } from "package-loaders";

await packageImports(packageDir, packageJson); // ["./loaders/text.mjs", "tsx"]
loaderFlagsIn(process.env.NODE_OPTIONS ?? ""); // ["--import tsx"]
```

`packageImports(packageDir, packageJson)` returns, in Node's order:

1. `nodeOptions.import` from `node.config.json` at the package root, the place for loaders when there is no command line to put a flag on (a library, a component). Node reads it only with `--config-file`; this reads it regardless.
2. The `--import` flags of the package.json scripts, all scripts in order. `--import` counts in any command (`tsx --import …` passes it to Node).

A loader listed twice is kept once. Each is as written: a path (resolved from the package folder, as Node resolves `--import` from its working directory) or a package name.

Fails, as not supported yet:

- `--require`, `--loader`, `--experimental-loader` in a script (and `-r` in a `node …` command; in others, like `rm -r`, it means something else).
- `require` or `experimental-loader` in `node.config.json`, and its versioned `configs` form. Invalid JSON (Node accepts no comments here either).

`loaderFlagsIn(nodeOptions)` lists the loader flags in a NODE_OPTIONS string. NODE_OPTIONS is never read for loaders: it belongs to whoever runs the tool, not to the package.

Script parsing is naive: whitespace-split, no quotes or variables.

This is a private workspace package -- not published to npm.
