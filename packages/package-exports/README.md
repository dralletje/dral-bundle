# package-exports

The file a package subpath points at through the package's own package.json, as Node's ESM resolver finds it, without a `node_modules` folder: for packages read from their source.

```ts
import { resolvePackageExport } from "package-exports";

resolvePackageExport(packageJson, ".", ["node", "import"]); // "./src/index.ts"
resolvePackageExport(packageJson, "./greet", ["node", "import"]); // "./src/greet.ts", or null if not exported
```

- `subpath` is `"."` for the package itself, `"./x"` for `<name>/x`
- `conditions` apply in the order the package.json writes them; `default` always applies
- Handles a string or conditions object as the `"."` export, subpath maps, `*` patterns (the longest prefix wins), `null` exclusions and arrays
- Without `exports`: `"."` is `main`, and any other subpath is the file at that path

`matchSubpath(keys, subpath)` is the key matching on its own, for an `exports` subpath map or an `imports` map: `{ key, match }` (what the `*` stands for), or null.
