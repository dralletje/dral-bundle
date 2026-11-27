import { workerData, parentPort } from "node:worker_threads"
import Module from "node:module"

declare global {
  var __patchedRegister: (...args: unknown[]) => void
}

const port = parentPort!
const { targetPath } = workerData as { targetPath: string }

// Set up a global interceptor that the transformed source will call
globalThis.__patchedRegister = function patchedRegister(...args: unknown[]) {
  port.postMessage({
    type: "register-call",
    args: args.map((arg) => {
      if (arg instanceof URL) return arg.href
      return arg
    }),
  })
  // Don't call the original — we just want to capture the call
}

// Use registerHooks to transform any module that imports `register` from `node:module`.
// Built-in module ESM named exports cannot be patched directly, so we rewrite the
// import statement in the target file's source code to use our global interceptor instead.
Module.registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context)

    // Get the source as a string (it may be a Buffer for .ts files)
    let source: string | null = null
    if (typeof result.source === "string") {
      source = result.source
    } else if (result.source) {
      source = Buffer.from(result.source).toString("utf8")
    }

    if (
      source &&
      (source.includes('from "node:module"') ||
        source.includes("from 'node:module'"))
    ) {
      // Replace `import { register } from "node:module"` with a const assignment
      // that uses our global interceptor. Other named imports are preserved.
      const transformed = source.replace(
        /import\s*\{([^}]*)\}\s*from\s*["']node:module["']\s*;?/g,
        (_match, imports: string) => {
          const importNames = imports.split(",").map((s: string) => s.trim())
          const replacements = importNames.map((name: string) => {
            const parts = name.split(/\s+as\s+/)
            const originalName = parts[0].trim()
            const localName = (parts[1] || parts[0]).trim()
            if (originalName === "register") {
              return `const ${localName} = globalThis.__patchedRegister;`
            }
            // Keep other imports from node:module intact
            return `import { ${name} } from "node:module";`
          })
          return replacements.join("\n")
        },
      )

      return { ...result, source: transformed }
    }

    return result
  },
})

try {
  await import(targetPath)
  port.postMessage({ type: "done" })
} catch (error) {
  port.postMessage({ type: "error", message: String(error) })
}
