import greeting from "../shared/greeting.txt" with { type: "text" }

console.log("=== Node ESM Loader Example ===")
console.log("Loaded text:", greeting)
console.log("Type:", typeof greeting)
