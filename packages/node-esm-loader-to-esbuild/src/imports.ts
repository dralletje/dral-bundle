import path from "node:path"
import { pathToFileURL } from "node:url"
import type * as esbuild from "esbuild"
import { hooksPlugin } from "./plugin.ts"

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

