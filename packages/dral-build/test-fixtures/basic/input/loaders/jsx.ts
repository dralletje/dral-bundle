import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { transformSync } from "esbuild"

// JSX in .tsx and .jsx files, compiled to plain JavaScript with the
// automatic runtime: Node only strips types, so JSX needs a loader
registerHooks({
  load(url, context, nextLoad) {
    if (!/\.[jt]sx$/.test(new URL(url).pathname)) return nextLoad(url, context)
    const source = readFileSync(fileURLToPath(url), "utf-8")
    const result = transformSync(source, {
      loader: url.endsWith(".tsx") ? "tsx" : "jsx",
      jsx: "automatic",
      format: "esm",
    })
    return { format: "module", source: result.code, shortCircuit: true }
  },
})
