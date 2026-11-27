import { register } from "node:module"

register("./my-hooks.ts", {
  parentURL: import.meta.url,
  data: { source: "dependency" },
})
