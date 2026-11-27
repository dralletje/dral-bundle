/**
 * Node.js ESM loader hooks that resolve extensionless imports.
 *
 * This loader has ONLY a resolve hook (no load hook). It intercepts imports
 * that don't have a file extension and tries to resolve them by appending `.ts`.
 * For relative paths (./  or ../) without an extension, it attempts to resolve
 * with `.ts` appended. If that fails, it falls back to the original specifier.
 */

interface ResolveContext {
  conditions: string[]
  importAttributes: Record<string, string>
  parentURL?: string
}

type NextResolve = (
  specifier: string,
  context: ResolveContext,
) => Promise<{ url: string; format?: string; shortCircuit?: boolean }>

export async function resolve(
  specifier: string,
  context: ResolveContext,
  nextResolve: NextResolve,
) {
  // Check if specifier is a relative path (starts with ./ or ../)
  // and has no file extension (no `.` in the last path segment)
  let lastSegment = specifier.split("/").pop() ?? ""
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && !lastSegment.includes(".")) {
    try {
      // Try to resolve with .ts appended
      const result = await nextResolve(specifier + ".ts", context)
      return result
    } catch (error) {
      // If that fails, fall back to the original specifier
      return nextResolve(specifier, context)
    }
  }

  // For non-relative specifiers or specifiers with extensions, just call nextResolve
  return nextResolve(specifier, context)
}
