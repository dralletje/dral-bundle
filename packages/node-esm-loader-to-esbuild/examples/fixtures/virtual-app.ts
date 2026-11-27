import env from "virtual:env"
import timestamp from "virtual:timestamp"

console.log("=== Virtual Modules Loader ===")
console.log("env:", env.NODE_ENV, env.APP_NAME)
console.log("build time:", timestamp.buildTime)
