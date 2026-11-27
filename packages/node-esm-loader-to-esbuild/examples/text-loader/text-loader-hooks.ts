/**
 * Node.js ESM loader hooks that handle `import ... with { type: "text" }`.
 *
 * When a module is imported with the "text" import attribute, this loader
 * reads the file and returns its contents as a default-exported string.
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

export async function resolve(
  specifier: string,
  context: ResolveContext,
  nextResolve: NextResolve,
) {
  if (context.importAttributes.type === "text") {
    // Let Node resolve the URL normally, but tag the format so our load hook picks it up
    let result = await nextResolve(specifier, context)
    return { ...result, importAttributes: context.importAttributes }
  }
  return nextResolve(specifier, context)
}

export async function load(
  url: string,
  context: LoadContext,
  nextLoad: NextLoad,
) {
  if (context.importAttributes.type === "text") {
    let fileUrl = new URL(url)
    let source = await readFile(fileUrl, "utf-8")
    return {
      format: "module",
      source: `export default ${JSON.stringify(source)};`,
      shortCircuit: true,
    }
  }
  return nextLoad(url, context)
}
