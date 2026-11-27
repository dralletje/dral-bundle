import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"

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

export async function resolve(
  specifier: string,
  context: ResolveContext,
  nextResolve: Function,
): Promise<any> {
  const result = await nextResolve(specifier, context)

  if (context.importAttributes.type === "text") {
    return {
      ...result,
      importAttributes: { type: "text" },
    }
  }

  return result
}

export async function load(
  url: string,
  context: LoadContext,
  nextLoad: Function,
): Promise<any> {
  if (context.importAttributes.type === "text") {
    const filePath = fileURLToPath(url)
    const source = await readFile(filePath, "utf-8")

    return {
      format: "module",
      source: `export default ${JSON.stringify(source.trim())};\n`,
      shortCircuit: true,
    }
  }

  return nextLoad(url, context)
}
