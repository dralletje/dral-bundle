/**
 * Node.js ESM loader hooks that handle `.yaml` and `.yml` files.
 *
 * This loader intercepts YAML files by URL pattern in the load hook only.
 * It reads the file, does a naive YAML parse (key: value lines), and returns
 * a JS module that default-exports the parsed object.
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

type NextResolve = (
  specifier: string,
  context: ResolveContext,
) => Promise<{ url: string; format?: string; shortCircuit?: boolean }>

type NextLoad = (
  url: string,
  context: LoadContext,
) => Promise<{ format: string; source: string | ArrayBuffer; shortCircuit?: boolean }>

/**
 * Simple YAML parser that handles key: value lines.
 * Handles quoted strings and basic type inference.
 */
function parseYaml(content: string): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  const lines = content.split("\n")

  for (const line of lines) {
    const trimmed = line.trim()

    // Skip empty lines and comments
    if (!trimmed || trimmed.startsWith("#")) {
      continue
    }

    // Find the first colon
    const colonIndex = trimmed.indexOf(":")
    if (colonIndex === -1) {
      continue
    }

    const key = trimmed.substring(0, colonIndex).trim()
    let value = trimmed.substring(colonIndex + 1).trim()

    // Skip if no key
    if (!key) {
      continue
    }

    // Parse the value
    if (value === "") {
      result[key] = null
    } else if (value.toLowerCase() === "true") {
      result[key] = true
    } else if (value.toLowerCase() === "false") {
      result[key] = false
    } else if (value.toLowerCase() === "null") {
      result[key] = null
    } else if (/^\d+$/.test(value)) {
      result[key] = parseInt(value, 10)
    } else if (/^\d+\.\d+$/.test(value)) {
      result[key] = parseFloat(value)
    } else if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      // Remove quotes
      result[key] = value.slice(1, -1)
    } else {
      // Treat as string
      result[key] = value
    }
  }

  return result
}

export async function load(
  url: string,
  context: LoadContext,
  nextLoad: NextLoad,
) {
  // Check if URL ends with .yaml or .yml
  if (url.endsWith(".yaml") || url.endsWith(".yml")) {
    try {
      const fileUrl = new URL(url)
      const content = await readFile(fileUrl, "utf-8")
      const parsed = parseYaml(content)
      const source = `export default ${JSON.stringify(parsed)};`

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
