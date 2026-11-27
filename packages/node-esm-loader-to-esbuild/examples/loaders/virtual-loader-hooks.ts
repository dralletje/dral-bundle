/**
 * Node.js ESM loader hooks that handle virtual modules.
 *
 * This loader intercepts bare specifiers starting with `virtual:` and maps them
 * to virtual modules. There is NO file on disk — the content is generated
 * entirely in the load hook.
 */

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
  // Check if specifier starts with "virtual:"
  if (specifier.startsWith("virtual:")) {
    // Return a virtual URL with the virtual: scheme
    return {
      url: "virtual:" + specifier.slice(8),
      shortCircuit: true,
    }
  }

  return nextResolve(specifier, context)
}

export async function load(
  url: string,
  context: LoadContext,
  nextLoad: NextLoad,
) {
  // Check if URL starts with "virtual:"
  if (url.startsWith("virtual:")) {
    // Extract the module name after "virtual:"
    const moduleName = url.slice(8)

    let source: string

    if (moduleName === "env") {
      // Return environment variables module
      const envData = {
        NODE_ENV: "production",
        APP_NAME: "test-app",
      }
      source = `export default ${JSON.stringify(envData)};`
    } else if (moduleName === "timestamp") {
      // Return timestamp module with hardcoded value for determinism
      const timestampData = {
        buildTime: "2025-01-01T00:00:00Z",
      }
      source = `export default ${JSON.stringify(timestampData)};`
    } else {
      // For any other virtual module, return an object with the module name
      const data = {
        name: moduleName,
      }
      source = `export default ${JSON.stringify(data)};`
    }

    return {
      format: "module",
      source,
      shortCircuit: true,
    }
  }

  return nextLoad(url, context)
}
