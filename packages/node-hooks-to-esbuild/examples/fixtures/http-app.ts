import greeting from "https://example.com/api/greeting.js"
import { add, multiply } from "https://example.com/api/math.js"

console.log("=== HTTP Loader ===")
console.log("greeting:", greeting)
console.log("2 + 3 =", add(2, 3))
console.log("4 * 5 =", multiply(4, 5))
