/**
 * Worker that answers resolve and load requests through Node's own module
 * customization hooks, without running the modules.
 *
 * It first installs the package's hooks: runs its `--import` modules in
 * order (files or packages, which may call `register()` or
 * `registerHooks()`). Without any, it answers as plain Node would: the
 * baseline the hooked answers are compared against.
 *
 * Then it adds one more `registerHooks()` probe. Hooks registered with
 * `registerHooks()` run last-registered first, and before any `register()`
 * hooks, so the probe sees every request first:
 *
 * - `hooked-resolve:<id>`: resolves the request's specifier from its parent
 *   through the whole chain (the package's hooks, then Node's default).
 * - `hooked-load:<id>`: loads the request's URL through the whole chain,
 *   records `{ format, source }`, and answers Node with an empty module, so
 *   nothing the package wrote ever runs. Each request gets a unique URL
 *   (a query parameter, removed again before the package's hooks see it),
 *   or Node would answer a repeat from its module cache.
 */

import { registerHooks } from "node:module"
import { parentPort, workerData } from "node:worker_threads"

export type HooksSetup =
  /**
   * `--import` specifiers, in Node's order, resolved as Node resolves them:
   * from `parentURL` (the working directory, ending in "/"). A path
   * ("./register.ts") or a package name ("tsx") alike.
   */
  | { kind: "import"; specifiers: string[]; parentURL: string }
  | { kind: "none" }

export type HooksRequest =
  | { id: number; type: "resolve"; specifier: string; parentURL?: string; attributes: Record<string, string> }
  | { id: number; type: "load"; url: string; attributes: Record<string, string> }

export type HooksResponse =
  | { id: number; ok: true; url?: string; importAttributes?: Record<string, string>; format?: string; source?: string | null }
  | { id: number; ok: false; error: string; code?: string }

const port = parentPort!
const setup = workerData as HooksSetup

if (setup.kind === "import") {
  // Resolve each specifier from parentURL, through whatever hooks the
  // earlier ones installed, as Node does for consecutive --import flags.
  // A plain import() here would resolve from this worker's own file.
  let pending: string | null = null
  const resolver = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier !== "node-hooks-worker:import" || pending === null) {
        return nextResolve(specifier, context)
      }
      return { ...nextResolve(pending, { ...context, parentURL: setup.parentURL }), shortCircuit: true }
    },
  })
  try {
    for (const specifier of setup.specifiers) {
      pending = specifier
      const url = import.meta.resolve("node-hooks-worker:import")
      pending = null
      await import(url)
    }
  } finally {
    resolver.deregister()
  }
}

const REQUEST_PARAMETER = "node-hooks-worker"
const requests = new Map<string, HooksRequest>()
const loaded = new Map<string, { format?: string; source: string | null }>()
// The import attributes a resolve chain answered with: Node keeps the module
// under these, not the ones the import was written with
const resolvedAttributes = new Map<string, Record<string, string> | undefined>()

function sourceToString(source: unknown): string | null {
  if (source == null) return null
  if (typeof source === "string") return source
  if (source instanceof ArrayBuffer) return Buffer.from(source).toString("utf-8")
  if (ArrayBuffer.isView(source)) {
    return Buffer.from(source.buffer, source.byteOffset, source.byteLength).toString("utf-8")
  }
  return String(source)
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("hooked-resolve:")) {
      const request = requests.get(specifier.slice("hooked-resolve:".length))
      if (request?.type !== "resolve") throw new Error(`Unknown request ${specifier}`)
      const result = nextResolve(request.specifier, {
        ...context,
        parentURL: request.parentURL,
        importAttributes: request.attributes,
      })
      // Only the attributes that are set (Node types their values as string | undefined)
      const attributes: Record<string, string> = {}
      for (const [key, value] of Object.entries(result.importAttributes ?? request.attributes)) {
        if (typeof value === "string") attributes[key] = value
      }
      resolvedAttributes.set(specifier.slice("hooked-resolve:".length), attributes)
      return { ...result, shortCircuit: true }
    }
    if (specifier.startsWith("hooked-load:")) {
      const id = specifier.slice("hooked-load:".length)
      const request = requests.get(id)
      if (request?.type !== "load") throw new Error(`Unknown request ${specifier}`)
      const url = new URL(request.url)
      url.searchParams.set(REQUEST_PARAMETER, id)
      return { url: url.href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },

  load(url, context, nextLoad) {
    const marked = new URL(url)
    const id = marked.searchParams.get(REQUEST_PARAMETER)
    const request = id === null ? undefined : requests.get(id)
    if (id === null || request?.type !== "load") return nextLoad(url, context)

    const attributes = { ...context.importAttributes, ...request.attributes }
    // Node refuses JSON without `type: "json"`; the build asks for the file
    // whatever the importer said
    if (context.format === "json" && attributes.type == null) attributes.type = "json"

    const result = nextLoad(request.url, { ...context, importAttributes: attributes })
    loaded.set(id, { format: result.format ?? undefined, source: sourceToString(result.source) })
    return { format: "module", source: "", shortCircuit: true }
  },
})

port.on("message", async (request: HooksRequest) => {
  const key = String(request.id)
  requests.set(key, request)
  try {
    if (request.type === "resolve") {
      const url = import.meta.resolve(`hooked-resolve:${key}`)
      const importAttributes = resolvedAttributes.get(key)
      port.postMessage({ id: request.id, ok: true, url, importAttributes } satisfies HooksResponse)
    } else {
      await import(`hooked-load:${key}`)
      const result = loaded.get(key)
      port.postMessage({ id: request.id, ok: true, format: result?.format, source: result?.source ?? null } satisfies HooksResponse)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const code = typeof error === "object" && error != null && "code" in error ? String(error.code) : undefined
    port.postMessage({ id: request.id, ok: false, error: message, code } satisfies HooksResponse)
  } finally {
    requests.delete(key)
    loaded.delete(key)
    resolvedAttributes.delete(key)
  }
})

port.postMessage({ ready: true })
