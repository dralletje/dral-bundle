/**
 * Node.js ESM loader hooks that transform TypeScript files.
 *
 * This loader intercepts `.ts` files (but not `.d.ts`) in the load hook.
 * It reads the original source via nextLoad, then applies a source-to-source
 * transformation: it prepends a `// [instrumented]` comment before every
 * exported function declaration.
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
 * Transform source code by prepending `// [instrumented]` comment
 * before every exported function declaration.
 */
function transformSource(source: string): string {
  // Split into lines to process
  const lines = source.split("\n")
  const result: string[] = []

  for (const line of lines) {
    // Check if this line matches "export function NAME("
    if (/^\s*export\s+function\s+\w+\s*\(/.test(line)) {
      // Prepend the instrumentation comment
      result.push("// [instrumented]")
    }
    result.push(line)
  }

  return result.join("\n")
}

export async function load(
  url: string,
  context: LoadContext,
  nextLoad: NextLoad,
) {
  // Check if URL ends with .ts but NOT .d.ts
  if (url.endsWith(".ts") && !url.endsWith(".d.ts")) {
    try {
      const result = await nextLoad(url, context)

      // Convert source to string if it's an ArrayBuffer
      let sourceStr: string
      if (typeof result.source === "string") {
        sourceStr = result.source
      } else if (result.source instanceof ArrayBuffer) {
        sourceStr = new TextDecoder().decode(result.source)
      } else {
        sourceStr = String(result.source)
      }

      // Apply transformation
      const transformedSource = transformSource(sourceStr)

      return {
        format: result.format,
        source: transformedSource,
        shortCircuit: true,
      }
    } catch (error) {
      // If nextLoad fails, re-throw the error
      throw error
    }
  }

  return nextLoad(url, context)
}
