import path from "node:path"
import type * as esbuild from "esbuild"
import { hooksPlugin } from "./plugin.ts"

interface NodeLoaderToEsbuildOptions {
  data?: unknown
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
