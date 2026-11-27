import * as esbuild from "esbuild"
import { readFile } from "node:fs/promises"
import path from "node:path"

/**
 * A hand-written esbuild plugin that does the same thing as the ESM text loader:
 * it intercepts imports with `{ type: "text" }` and returns the file contents
 * as a default-exported string.
 */
let textPlugin: esbuild.Plugin = {
  name: "text-import",
  setup(build) {
    // esbuild represents import attributes via the `with` field.
    // We use an onResolve filter to tag .txt files that have the right attribute.
    build.onResolve({ filter: /\.txt$/ }, (args) => {
      if (args.with?.type === "text") {
        return {
          path: path.resolve(args.resolveDir, args.path),
          namespace: "text-import",
        }
      }
      return undefined
    })

    build.onLoad({ filter: /.*/, namespace: "text-import" }, async (args) => {
      let contents = await readFile(args.path, "utf-8")
      return {
        contents: `export default ${JSON.stringify(contents)};`,
        loader: "js",
      }
    })
  },
}

let thisDir = new URL(".", import.meta.url).pathname

await esbuild.build({
  entryPoints: [path.resolve(thisDir, "app.ts")],
  bundle: true,
  outfile: path.resolve(thisDir, "dist/bundle.mjs"),
  format: "esm",
  platform: "node",
  plugins: [textPlugin],
})

console.log("esbuild-native: build complete")
