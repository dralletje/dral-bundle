/**
 * The marker loader again, as synchronous in-thread hooks: registerHooks()
 * (Node 22.15+), which replaces the deprecated register(). The hooks are
 * functions in this file, with no hooks module to point at.
 *
 * It replaces __LOADER_MARKER__ in .ts sources with "transformed (sync)".
 */

import { registerHooks } from "node:module"

registerHooks({
  load(url, context, nextLoad) {
    let result = nextLoad(url, context)
    if (!url.endsWith(".ts") || result.source == null) {
      return result
    }
    let source =
      typeof result.source === "string"
        ? result.source
        : new TextDecoder().decode(result.source)
    return { ...result, source: source.replaceAll("__LOADER_MARKER__", "transformed (sync)") }
  },
})
