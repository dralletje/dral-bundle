/**
 * Node.js ESM loader hooks that handle `.module.css` files.
 *
 * This loader intercepts CSS Module files by URL pattern in the load hook.
 * It reads the CSS file, extracts class names from simple selectors (`.className { ... }`),
 * generates scoped names, and returns a JS module that default-exports the mapping
 * and also exports the original CSS as a named export.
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
 * Extract class names from CSS content.
 * Matches simple selectors like `.className { ... }`
 */
function extractClassNames(cssContent: string): string[] {
  const classNameRegex = /\.([a-zA-Z_][\w-]*)\s*\{/g
  const classNames: string[] = []
  let match

  while ((match = classNameRegex.exec(cssContent)) !== null) {
    classNames.push(match[1])
  }

  return classNames
}

/**
 * Generate a scoped name for a class.
 * Uses a deterministic format: `${className}_scoped`
 */
function generateScopedName(className: string): string {
  return `${className}_scoped`
}

export async function load(
  url: string,
  context: LoadContext,
  nextLoad: NextLoad,
) {
  // Check if URL ends with .module.css
  if (url.endsWith(".module.css")) {
    try {
      const fileUrl = new URL(url)
      const cssContent = await readFile(fileUrl, "utf-8")

      // Extract class names from CSS
      const classNames = extractClassNames(cssContent)

      // Generate the mapping object
      const mapping: Record<string, string> = {}
      for (const className of classNames) {
        mapping[className] = generateScopedName(className)
      }

      // Create the JS module source
      const mappingJson = JSON.stringify(mapping)
      const cssJson = JSON.stringify(cssContent)
      const source = `export default ${mappingJson};\nexport const css = ${cssJson};`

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
