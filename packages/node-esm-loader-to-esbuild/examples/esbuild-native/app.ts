import greeting from "../shared/greeting.txt" with { type: "text" }

console.log("=== esbuild Native Plugin Example ===")
console.log("Loaded text:", greeting)
console.log("Type:", typeof greeting)
