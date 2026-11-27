import greeting from "../shared/greeting.txt" with { type: "text" }

console.log("=== esbuild from ESM Loader Example ===")
console.log("Loaded text:", greeting)
console.log("Type:", typeof greeting)
