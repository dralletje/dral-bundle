import { register } from "node:module"
import { loaderPath, data } from "./config.ts"

register(loaderPath, {
  parentURL: import.meta.url,
  data,
})
