import { register } from "node:module"

register("./initialize-loader-hooks.ts", {
  parentURL: import.meta.url,
  data: { prefix: "[PREFIXED] " },
})
