/**
 * Converts Node.js module customization hooks into an esbuild plugin.
 *
 * Node runs the hooks itself: a worker installs them (by running a
 * package's `--import` file, which may call `register()` or
 * `registerHooks()`, or by `register()`ing a hooks module) and answers
 * resolve and load requests through Node's real hook chain, without running
 * any module (see hooks-worker.ts).
 *
 * A second worker without hooks gives plain Node's answer to the same
 * request. Where both agree, the hooks passed through, and esbuild handles
 * the import or file as it would without the plugin. Where they differ:
 *
 * - resolve to another file: esbuild gets that path.
 * - resolve to the same non-code file (.txt, .yaml) that the hooks load
 *   differently: esbuild gets the path, so it loads it through the hooks
 *   instead of leaving an import the output cannot run without them.
 * - resolve to a URL that is not a file (`virtual:x`, `https://…`): the
 *   module lives in the "node-esm-loader" namespace and is loaded through
 *   the hooks.
 * - load: esbuild gets the hooked source, with a loader from Node's format
 *   (`module-typescript` → ts, `json` → json, …).
 *
 * Supports everything Node's hooks do, since Node runs them: resolve and
 * load hooks, initialize data, import attributes, sync `registerHooks()` and
 * async `register()`.
 */

import type * as esbuild from "esbuild"
import { pathToFileURL, fileURLToPath } from "node:url"
import path from "node:path"
import { startHooksWorker } from "./hooks-host.ts"
import type { HooksAnswer, HooksWorker } from "./hooks-host.ts"
import type { HooksSetup } from "./hooks-worker.ts"

interface NodeLoaderToEsbuildOptions {
  data?: unknown
}

/** Plain Node, no hooks: one worker for the whole process, started on first use. */
let baselineWorker: Promise<HooksWorker> | null = null
function baseline(): Promise<HooksWorker> {
  baselineWorker ??= startHooksWorker({ kind: "none" })
  return baselineWorker
}

/**
 * The esbuild loader for what a load hook returned. Node's format says what
 * the source is; for plain module/commonjs the file extension still decides
 * TypeScript or JSX that a hook instrumented but left in its language.
 */
function esbuildLoader(filePath: string, format: string | undefined): esbuild.Loader {
  let ext = path.extname(filePath).toLowerCase()
  switch (format) {
    case "json":
      return "json"
    case "wasm":
      return "file"
    case "module-typescript":
    case "commonjs-typescript":
      return ext === ".tsx" ? "tsx" : "ts"
  }
  switch (ext) {
    case ".ts": return "ts"
    case ".tsx": return "tsx"
    case ".jsx": return "jsx"
    default: return "js"
  }
}

/** JavaScript or TypeScript, which esbuild compiles itself. */
function isCode(url: string): boolean {
  return /\.[mc]?[jt]sx?$/.test(new URL(url).pathname)
}

function sameAnswer(a: HooksAnswer, b: HooksAnswer): boolean {
  return a.ok && b.ok && a.url === b.url && a.format === b.format && a.source === b.source
}

/**
 * An esbuild plugin that applies the hooks a worker installs with `setup`.
 * The workers start when esbuild first sets the plugin up, once per plugin.
 */
function hooksPlugin(name: string, setup: HooksSetup): esbuild.Plugin {
  let hookedWorker: Promise<HooksWorker> | null = null

  return {
    name,

    async setup(build) {
      hookedWorker ??= startHooksWorker(setup)
      let [hooked, plain] = await Promise.all([hookedWorker, baseline()])

      build.onResolve({ filter: /.*/ }, async (args) => {
        if (args.kind === "entry-point") return undefined

        let attributes = args.with ?? {}
        let parentURL =
          args.namespace === "node-esm-loader" ? args.importer
          : args.importer ? pathToFileURL(args.importer).href
          : undefined

        let [hookedAnswer, plainAnswer] = await Promise.all([
          hooked.resolve(args.path, parentURL, attributes),
          plain.resolve(args.path, parentURL, attributes),
        ])

        if (!hookedAnswer.ok) {
          // Plain Node cannot resolve it either: leave it to esbuild
          if (!plainAnswer.ok) return undefined
          return { errors: [{ text: `Resolve hook failed for ${args.path}: ${hookedAnswer.error}` }] }
        }

        let url = hookedAnswer.url!
        if (url.startsWith("node:")) return undefined
        if (url.startsWith("file:")) {
          // A hook pointed the import at another file
          if (!sameAnswer(hookedAnswer, plainAnswer)) return { path: fileURLToPath(url) }

          // Same file. Code is left to esbuild (a file-by-file build compiles
          // it on its own, with these hooks). Anything else the hooks turn
          // into a module (a .txt, a .yaml) must be loaded through them, or
          // the output would import a file it cannot run without the hooks.
          if (isCode(url)) return undefined
          let [hookedLoad, plainLoad] = await Promise.all([
            hooked.load(url, attributes),
            plain.load(url, attributes),
          ])
          if (!hookedLoad.ok || sameAnswer(hookedLoad, plainLoad)) return undefined
          return { path: fileURLToPath(url) }
        }
        // Not a file: only the hooks can load it
        return { path: url, namespace: "node-esm-loader", pluginData: { attributes } }
      })

      build.onLoad({ filter: /.*/, namespace: "node-esm-loader" }, async (args) => {
        let attributes = args.pluginData?.attributes ?? args.with ?? {}
        let answer = await hooked.load(args.path, attributes)
        if (!answer.ok) {
          return { errors: [{ text: `Load hook failed for ${args.path}: ${answer.error}` }] }
        }
        return { contents: answer.source ?? "", loader: esbuildLoader(args.path, answer.format) }
      })

      build.onLoad({ filter: /.*/ }, async (args) => {
        let url = pathToFileURL(args.path).href
        let attributes = args.with ?? {}
        let [hookedAnswer, plainAnswer] = await Promise.all([
          hooked.load(url, attributes),
          plain.load(url, attributes),
        ])

        if (!hookedAnswer.ok) {
          // Plain Node cannot load it either (a .tsx, say): esbuild can
          if (!plainAnswer.ok) return undefined
          return { errors: [{ text: `Load hook failed for ${url}: ${hookedAnswer.error}` }] }
        }
        // The hooks passed through, or left the source to be read from disk
        // (CommonJS under register()): esbuild loads the file itself
        if (sameAnswer(hookedAnswer, plainAnswer) || hookedAnswer.source == null) return undefined

        return { contents: hookedAnswer.source, loader: esbuildLoader(args.path, hookedAnswer.format) }
      })
    },
  }
}

/**
 * Convert a Node.js hooks module (a file that exports `resolve`, `load`
 * and/or `initialize`) into an esbuild plugin, as `register(loaderPath,
 * { data })` would apply it.
 *
 * @param loaderPath - Absolute filesystem path to the hooks module.
 * @param options - Optional `data` for its `initialize` hook.
 */
export function nodeLoaderToEsbuild(
  loaderPath: string,
  options?: NodeLoaderToEsbuildOptions,
): esbuild.Plugin {
  return hooksPlugin(`node-loader:${path.basename(loaderPath)}`, {
    kind: "hooks",
    file: path.resolve(loaderPath),
    data: options?.data,
  })
}

/**
 * Apply what `node --import a --import b …` would: run the `--import`
 * modules in this order, in one worker, and apply every hook they install
 * (with `register()` or `registerHooks()`) to the build, chained as Node
 * chains them.
 *
 * @param specifiers - The `--import` values, in order: paths ("./register.ts")
 *                     or package names ("tsx"), as on the command line.
 * @param cwd - The directory Node would run in; specifiers resolve from it.
 */
export function nodeImportsToEsbuild(specifiers: string[], cwd: string): esbuild.Plugin {
  return hooksPlugin(`node-import:${specifiers.join(",")}`, {
    kind: "import",
    specifiers,
    parentURL: pathToFileURL(path.resolve(cwd) + path.sep).href,
  })
}

/**
 * Convert a Node.js `--import` file into esbuild plugins: whatever hooks it
 * installs, with `register()` or `registerHooks()`, apply to the build.
 *
 * @param registerFilePath - Absolute or relative filesystem path to the file
 * @returns One plugin for all the hooks the file installs
 */
export async function nodeRegisterToEsbuild(
  registerFilePath: string,
): Promise<esbuild.Plugin[]> {
  return [nodeImportsToEsbuild([pathToFileURL(path.resolve(registerFilePath)).href], process.cwd())]
}
