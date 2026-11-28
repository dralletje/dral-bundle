/**
 * A loader for JSX: `--import @dral/bundle/jsx-loader`, or in a package's
 * node.config.json:
 *
 *   { "nodeOptions": { "import": ["@dral/bundle/jsx-loader"] } }
 *
 * .jsx and .tsx files get only their JSX transformed (automatic runtime,
 * from the file's `@jsxImportSource` pragma, `react/jsx-runtime` without
 * one; see jsx-transform). A .tsx stays TypeScript, answered as
 * `module-typescript`, so Node (or dral-build, or another loader) strips the
 * types afterwards. The source comes from the rest of the chain, so a loader
 * registered before this one still applies.
 */

import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { transformJsx } from "jsx-transform";

registerHooks({
  load(url, context, nextLoad) {
    if (!url.startsWith("file:")) return nextLoad(url, context);
    const { pathname } = new URL(url);
    if (!pathname.endsWith(".jsx") && !pathname.endsWith(".tsx"))
      return nextLoad(url, context);

    const format = pathname.endsWith(".tsx") ? "module-typescript" : "module";
    const loaded = nextLoad(url, { ...context, format });
    const source =
      typeof loaded.source === "string"
        ? loaded.source
        : loaded.source == null
          ? null
          : new TextDecoder().decode(loaded.source);
    if (source === null)
      throw new Error(
        `${url}: the loaders before the JSX loader returned no source`,
      );

    const { code, map } = transformJsx(source, fileURLToPath(url));
    const inlineMap =
      map === null
        ? ""
        : `\n//# sourceMappingURL=data:application/json;base64,${new TextEncoder().encode(map.toString()).toBase64()}`;
    return { format, source: code + inlineMap, shortCircuit: true };
  },
});
