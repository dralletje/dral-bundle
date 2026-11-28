/**
 * A loader for JSX: `--import @dral/bundle/jsx-loader`, or in a package's
 * node.config.json:
 *
 *   { "nodeOptions": { "import": ["@dral/bundle/jsx-loader"] } }
 *
 * .jsx and .tsx files get only their JSX transformed (automatic runtime,
 * from the file's `@jsxImportSource` pragma, `react/jsx-runtime` without
 * one; see jsx-transform). A .tsx stays TypeScript, answered as `module-typescript`,
 * so Node (or dral-build, or another loader) strips the types afterwards.
 */

import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { transformJsx } from "jsx-transform";

// Node 26 has Uint8Array.prototype.toBase64; the TypeScript and @types/node in use do not declare it yet
declare global {
  interface Uint8Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
    toBase64(): string;
  }
}

registerHooks({
  load(url, context, nextLoad) {
    if (!url.startsWith("file:")) return nextLoad(url, context);
    const { pathname } = new URL(url);
    if (!pathname.endsWith(".jsx") && !pathname.endsWith(".tsx")) return nextLoad(url, context);

    const path = fileURLToPath(url);
    const { code, map } = transformJsx(readFileSync(path, "utf-8"), path);
    const inlineMap = map === null ? "" : `\n//# sourceMappingURL=data:application/json;base64,${new TextEncoder().encode(map.toString()).toBase64()}`;
    return {
      format: pathname.endsWith(".tsx") ? "module-typescript" : "module",
      source: code + inlineMap,
      shortCircuit: true,
    };
  },
});
