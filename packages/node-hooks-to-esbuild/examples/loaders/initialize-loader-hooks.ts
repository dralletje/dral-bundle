/**
 * Node.js ESM loader hooks that use the initialize hook for configuration.
 *
 * This loader uses the `initialize` hook to receive configuration data passed
 * from the register call. The configuration specifies a prefix string that gets
 * prepended to all text file content loaded with importAttributes.type === "text".
 */

import { readFile } from "node:fs/promises"

interface ResolveContext {
  conditions: string[]
  importAttributes: Record<string, string>
  parentURL?: string
}

interface LoadContext {
  conditions: string[]
  importAttributes: Record<string, string>
  format?: string
}

type NextLoad = (
  url: string,
  context: LoadContext,
) => Promise<{ format: string; source: string | ArrayBuffer; shortCircuit?: boolean }>

interface InitializeData {
  prefix: string
}

// Module-level state to store configuration
let config: InitializeData = { prefix: "" }

/**
 * Initialize hook that receives configuration data.
 */
export function initialize(data: InitializeData) {
  config = data
}

/**
 * Load hook that handles .txt files with type="text" import attribute.
 */
export async function load(
  url: string,
  context: LoadContext,
  nextLoad: NextLoad,
) {
  // Check if this is a .txt file with type="text" import attribute
  if (url.endsWith(".txt") && context.importAttributes?.type === "text") {
    try {
      const fileUrl = new URL(url)
      const content = await readFile(fileUrl, "utf-8")

      // Prepend the configured prefix
      const prefixedContent = config.prefix + content

      // Return as a default export string
      const source = `export default ${JSON.stringify(prefixedContent)};`

      return {
        format: "module",
        source,
        shortCircuit: true,
      }
    } catch (error) {
      // If file reading fails, fall through to nextLoad
      return nextLoad(url, context)
    }
  }

  return nextLoad(url, context)
}
