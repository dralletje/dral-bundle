/**
 * Node.js ESM loader hooks that handle `http://` and `https://` URLs.
 *
 * This loader intercepts HTTP(S) import specifiers. In the resolve hook it recognizes
 * them and short-circuits. In the load hook it returns hardcoded mock responses
 * based on the URL (for deterministic testing, not actual network fetches).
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
  // Check if specifier starts with http:// or https://
  if (specifier.startsWith("http://") || specifier.startsWith("https://")) {
    return {
      url: specifier,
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
  // Check if url starts with http:// or https://
  if (url.startsWith("http://") || url.startsWith("https://")) {
    let source: string

    // Return hardcoded mock responses based on URL
    if (url === "https://example.com/api/greeting.js") {
      source = `export default "Hello from the internet!";`
    } else if (url === "https://example.com/api/math.js") {
      source = `export function add(a, b) { return a + b; }; export function multiply(a, b) { return a * b; };`
    } else {
      // Default mock response for any other http(s) URL
      source = `export default "mock response for: ${url}";`
    }

    return {
      format: "module",
      source,
      shortCircuit: true,
    }
  }

  return nextLoad(url, context)
}
