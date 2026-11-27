/**
 * Converts a Node.js ESM loader (customization hooks module) into an esbuild
 * plugin.
 *
 * This is a prototype / proof-of-concept. It works by:
 *
 * 1. Dynamically importing the loader hooks module to get its `resolve` and
 *    `load` functions.
 * 2. Wrapping them in esbuild's `onResolve` / `onLoad` callbacks.
 * 3. Translating between the two APIs:
 *    - esbuild's `args.with` → Node's `context.importAttributes`
 *    - Node's returned `source` → esbuild's `contents`
 *    - Node's `format: "module"` → esbuild's `loader: "js"`
 *
 * Supports:
 * - Loaders with resolve hooks (including those that return non-file:// URLs)
 * - Load-only loaders (no resolve hook)
 * - Source-to-source transforms
 * - Initialize hooks with configuration data
 * - Import attributes for selective handling
 */

import type * as esbuild from "esbuild"
import { readFile } from "node:fs/promises"
import { pathToFileURL, fileURLToPath } from "node:url"
import path from "node:path"
import { collect_registers } from "collect-registers"

interface NodeResolveContext {
  conditions: string[]
  importAttributes: Record<string, string>
  parentURL?: string
}

interface NodeResolveResult {
  url: string
  format?: string
  shortCircuit?: boolean
  importAttributes?: Record<string, string>
}

interface NodeLoadContext {
  conditions: string[]
  importAttributes: Record<string, string>
  format?: string
}

interface NodeLoadResult {
  format: string
  source: string | ArrayBuffer
  shortCircuit?: boolean
}

type NodeResolveHook = (
  specifier: string,
  context: NodeResolveContext,
  nextResolve: (
    specifier: string,
    context: NodeResolveContext,
  ) => Promise<NodeResolveResult>,
) => Promise<NodeResolveResult>

type NodeLoadHook = (
  url: string,
  context: NodeLoadContext,
  nextLoad: (
    url: string,
    context: NodeLoadContext,
  ) => Promise<NodeLoadResult>,
) => Promise<NodeLoadResult>

type NodeInitializeHook = (data: unknown) => void | Promise<void>

interface LoaderHooksModule {
  resolve?: NodeResolveHook
  load?: NodeLoadHook
  initialize?: NodeInitializeHook
}

interface NodeLoaderToEsbuildOptions {
  data?: unknown
}

/** Map from Node loader `format` to esbuild `loader` */
function nodeFormatToEsbuildLoader(format: string): esbuild.Loader {
  switch (format) {
    case "module":
      return "js"
    case "commonjs":
      return "js"
    case "json":
      return "json"
    case "wasm":
      return "file"
    default:
      return "js"
  }
}

/**
 * Map file extension to esbuild loader, for transform-style loaders.
 *
 * When a load hook transforms source but the content is still in the
 * original language (e.g., a .ts file that was instrumented but is still
 * TypeScript), we need to tell esbuild to process it with the right loader.
 *
 * For files where the hook generates entirely new content (e.g., .css → JS),
 * the node format ("module") already tells us the output is JavaScript.
 */
function fileExtensionToEsbuildLoader(filePath: string, nodeFormat: string): esbuild.Loader {
  // If the node format gives us a specific non-module format, use that
  if (nodeFormat === "json") return "json"
  if (nodeFormat === "wasm") return "file"

  // For files that need further compilation by esbuild (TypeScript, JSX),
  // use the file extension so esbuild processes the transformed source.
  let ext = path.extname(filePath).toLowerCase()
  switch (ext) {
    case ".ts": return "ts"
    case ".tsx": return "tsx"
    case ".jsx": return "jsx"
    // For all other extensions (.css, .yaml, .txt, .js, .mjs, etc.),
    // the load hook has already produced the final output format,
    // so use the node format to determine the esbuild loader.
    default: return nodeFormatToEsbuildLoader(nodeFormat)
  }
}

/**
 * A simplistic "next resolve" that mimics what Node would do: resolve the
 * specifier relative to the parent URL using basic file resolution.
 */
async function defaultNextResolve(
  specifier: string,
  context: NodeResolveContext,
): Promise<NodeResolveResult> {
  // If it's already a URL, pass through
  if (specifier.startsWith("file://") || specifier.startsWith("node:")) {
    return { url: specifier }
  }

  // Resolve relative to parent
  if (context.parentURL && (specifier.startsWith("./") || specifier.startsWith("../"))) {
    let resolved = new URL(specifier, context.parentURL)
    return { url: resolved.href }
  }

  // Bare specifier — we can't fully replicate Node's resolution here,
  // but for the prototype we just return it as-is and let esbuild handle it.
  return { url: specifier }
}

/**
 * A simplistic "next load" that reads the file from disk.
 */
async function defaultNextLoad(
  url: string,
  _context: NodeLoadContext,
): Promise<NodeLoadResult> {
  if (url.startsWith("file://")) {
    let filePath = fileURLToPath(url)
    let source = await readFile(filePath, "utf-8")
    return { format: "module", source }
  }
  throw new Error(`defaultNextLoad: cannot load ${url}`)
}

/**
 * Call a Node load hook and tell whether it actually changed anything.
 *
 * In Node, whatever a load hook returns is final, with or without
 * `shortCircuit` (that flag only says the hook did not call `nextLoad`).
 * So a hook that calls `nextLoad()` and returns a modified copy, as most
 * transform loaders do, has handled the file. Only a hook that hands back
 * what `nextLoad` gave it, unchanged, has passed through.
 */
async function callLoadHook(
  loadHook: NodeLoadHook,
  url: string,
  context: NodeLoadContext,
): Promise<{ result: NodeLoadResult; passedThrough: boolean }> {
  let nextResult: NodeLoadResult | undefined
  let nextLoad = async (nextUrl: string, nextContext: NodeLoadContext) => {
    nextResult = await defaultNextLoad(nextUrl, nextContext)
    return nextResult
  }

  let result = await loadHook(url, context, nextLoad)

  let passedThrough =
    nextResult != null
    && result.source === nextResult.source
    && result.format === nextResult.format
  return { result, passedThrough }
}

function sourceToString(source: string | ArrayBuffer): string {
  return typeof source === "string"
    ? source
    : Buffer.from(source).toString("utf-8")
}

function loadHookError(url: string, error: unknown): esbuild.OnLoadResult {
  let message = error instanceof Error ? error.message : String(error)
  return { errors: [{ text: `Load hook failed for ${url}: ${message}` }] }
}

/**
 * Convert a Node.js ESM loader hooks module into an esbuild plugin.
 *
 * @param loaderPath - Absolute filesystem path to the loader hooks module
 *                     (the file that exports `resolve` and/or `load`).
 * @param options - Optional configuration, including initialization data.
 * @returns An esbuild plugin.
 */
export function nodeLoaderToEsbuild(
  loaderPath: string,
  options?: NodeLoaderToEsbuildOptions,
): esbuild.Plugin {
  return {
    name: `node-loader:${path.basename(loaderPath)}`,

    async setup(build) {
      // Dynamically import the loader hooks module
      let loaderUrl = pathToFileURL(loaderPath).href
      let hooks: LoaderHooksModule = await import(loaderUrl)

      // Call initialize hook if it exists
      let initializeHook = (hooks as any).initialize
      if (initializeHook && typeof initializeHook === "function") {
        await initializeHook(options?.data)
      }

      let resolveHook = hooks.resolve
      let loadHook = hooks.load

      if (!resolveHook && !loadHook) {
        console.warn(
          `[node-loader-to-esbuild] Loader at ${loaderPath} exports neither resolve nor load`,
        )
        return
      }

      // We need to intercept *all* imports so we can check import attributes.
      // esbuild doesn't let us filter by import attributes, so we use a
      // catch-all filter and quickly bail out for imports that the loader
      // doesn't care about.

      if (resolveHook) {
        build.onResolve({ filter: /.*/ }, async (args) => {
          let importAttributes = args.with ?? {}

          let parentURL = args.importer
            ? pathToFileURL(args.importer).href
            : undefined

          let context: NodeResolveContext = {
            conditions: ["node", "import"],
            importAttributes,
            parentURL,
          }

          // Track whether nextResolve was called and what it returned,
          // so we can detect when the hook just passed through.
          let nextResolveWasCalled = false
          let nextResolveResult: NodeResolveResult | undefined

          // The "next" resolve just does basic file resolution
          let nextResolve = async (
            specifier: string,
            ctx: NodeResolveContext,
          ): Promise<NodeResolveResult> => {
            nextResolveWasCalled = true
            // Use our default, but also set resolveDir-aware resolution
            let result: NodeResolveResult
            if (
              specifier.startsWith("./")
              || specifier.startsWith("../")
            ) {
              let resolvedPath = path.resolve(args.resolveDir, specifier)
              result = { url: pathToFileURL(resolvedPath).href }
            } else {
              result = await defaultNextResolve(specifier, ctx)
            }
            nextResolveResult = result
            return result
          }

          try {
            let result = await resolveHook(args.path, context, nextResolve)

            // Determine if the hook actually handled this import or just
            // passed through to nextResolve.
            let hookHandled =
              result.shortCircuit
              || !nextResolveWasCalled
              || !nextResolveResult
              || result.url !== nextResolveResult.url
              || result.importAttributes != null

            // Also treat it as handled if there are import attributes from
            // the original import — the load hook may need them.
            let hasImportAttributes = Object.keys(importAttributes).length > 0

            if (!hookHandled && !hasImportAttributes) {
              // The hook passed through. But it may have resolved a
              // different specifier (e.g., extensionless → .ts).
              // In that case, we should tell esbuild about the new path.
              if (result.url.startsWith("file://")) {
                let resolvedPath = fileURLToPath(result.url)
                // Return in the default namespace so esbuild loads it normally
                return {
                  path: resolvedPath,
                }
              }
              // For non-file URLs that were pass-through, let esbuild handle it
              return undefined
            }

            // The hook handled this import, or there are import attributes
            // that the load hook may need.
            if (result.url.startsWith("file://")) {
              // The path in our namespace is only a label (onLoad reads
              // pluginData.resolvedUrl), but esbuild writes it into source
              // maps: keep it relative so output is the same on every machine.
              let workingDir = build.initialOptions.absWorkingDir ?? process.cwd()
              let label = path.relative(workingDir, fileURLToPath(result.url))
              return {
                path: label,
                namespace: "node-esm-loader",
                pluginData: { importAttributes, resolvedUrl: result.url },
              }
            }

            // Non-file URL (virtual:, https:, etc.) — use the URL as the path
            // in a custom namespace so esbuild doesn't try to resolve it on disk
            return {
              path: result.url,
              namespace: "node-esm-loader",
              pluginData: { importAttributes, resolvedUrl: result.url },
            }
          } catch {
            // If the loader throws, fall through to esbuild's default
          }

          return undefined
        })
      }

      if (loadHook) {
        build.onLoad(
          { filter: /.*/, namespace: "node-esm-loader" },
          async (args) => {
            let importAttributes = args.pluginData?.importAttributes ?? {}
            let url = args.pluginData?.resolvedUrl ?? pathToFileURL(args.path).href

            let context: NodeLoadContext = {
              conditions: ["node", "import"],
              importAttributes,
            }

            let loaded
            try {
              loaded = await callLoadHook(loadHook, url, context)
            } catch (error) {
              return loadHookError(url, error)
            }

            if (!loaded.passedThrough) {
              return {
                contents: sourceToString(loaded.result.source),
                loader: nodeFormatToEsbuildLoader(loaded.result.format),
              }
            }

            // The hook passed through: load the file as esbuild would
            // (only works for file:// URLs)
            if (url.startsWith("file://")) {
              let contents = await readFile(fileURLToPath(url), "utf-8")
              return { contents, loader: "default" }
            }

            return { contents: "", loader: "js" }
          },
        )

        // Also register in the default namespace so load-only loaders
        // (no resolve hook) and transform-style loaders can intercept
        // files that esbuild resolved normally.
        build.onLoad({ filter: /.*/ }, async (args) => {
          let importAttributes = (args as any).with ?? {}
          let url = pathToFileURL(args.path).href

          let context: NodeLoadContext = {
            conditions: ["node", "import"],
            importAttributes,
          }

          let loaded
          try {
            loaded = await callLoadHook(loadHook, url, context)
          } catch (error) {
            return loadHookError(url, error)
          }

          if (!loaded.passedThrough) {
            return {
              contents: sourceToString(loaded.result.source),
              loader: fileExtensionToEsbuildLoader(args.path, loaded.result.format),
            }
          }

          // The hook passed through: let esbuild load the file normally
          return undefined
        })
      }
    },
  }
}

/**
 * Convert a Node.js register file into an array of esbuild plugins.
 *
 * A register file is a module that calls `register()` from `node:module` to
 * register one or more ESM loader hooks. This function extracts all register
 * calls from the file and creates an esbuild plugin for each one.
 *
 * @param registerFilePath - Absolute or relative filesystem path to the register file
 * @returns A promise that resolves to an array of esbuild plugins
 */
export async function nodeRegisterToEsbuild(
  registerFilePath: string,
): Promise<esbuild.Plugin[]> {
  // Resolve the register file path to absolute
  let absoluteRegisterPath = path.resolve(registerFilePath)

  // Collect all register calls from the register file
  let registerCalls = await collect_registers(absoluteRegisterPath)

  // Create an esbuild plugin for each register call
  let plugins: esbuild.Plugin[] = []

  for (let call of registerCalls) {
    // Resolve the specifier relative to the parentURL to get the absolute hooks file path
    let hooksUrl = new URL(call.specifier, call.parentURL)
    let hooksPath = fileURLToPath(hooksUrl.href)

    // Create a plugin for this register call, passing along any data
    let plugin = nodeLoaderToEsbuild(hooksPath, { data: call.data })
    plugins.push(plugin)
  }

  return plugins
}
