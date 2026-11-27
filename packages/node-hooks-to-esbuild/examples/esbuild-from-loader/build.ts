import * as esbuild from "esbuild"
import path from "node:path"
import { nodeImportsToEsbuild } from "../../src/index.ts"

let thisDir = new URL(".", import.meta.url).pathname

// Apply what `node --import ../text-loader/register.ts` would, to esbuild:
// this is the whole point of this package.
let textPlugin = nodeImportsToEsbuild(["../text-loader/register.ts"], thisDir)

await esbuild.build({
  entryPoints: [path.resolve(thisDir, "app.ts")],
  bundle: true,
  outfile: path.resolve(thisDir, "dist/bundle.mjs"),
  format: "esm",
  platform: "node",
  plugins: [textPlugin],
})

console.log("esbuild-from-loader: build complete")
