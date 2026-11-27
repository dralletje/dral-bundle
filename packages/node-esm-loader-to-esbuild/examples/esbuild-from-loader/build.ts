import * as esbuild from "esbuild"
import path from "node:path"
import { nodeLoaderToEsbuild } from "../../src/index.ts"

let thisDir = new URL(".", import.meta.url).pathname

// Convert the Node ESM loader hooks into an esbuild plugin — this is the
// whole point of this package.
let textPlugin = nodeLoaderToEsbuild(
  new URL("../text-loader/text-loader-hooks.ts", import.meta.url).pathname,
)

await esbuild.build({
  entryPoints: [path.resolve(thisDir, "app.ts")],
  bundle: true,
  outfile: path.resolve(thisDir, "dist/bundle.mjs"),
  format: "esm",
  platform: "node",
  plugins: [textPlugin],
})

console.log("esbuild-from-loader: build complete")
