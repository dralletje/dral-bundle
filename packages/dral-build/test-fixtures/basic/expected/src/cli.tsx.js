#!/usr/bin/env node
import { jsxs } from "react/jsx-runtime";
import { calculate } from "./index.ts.js";
import { greet } from "./greeting.ts.js";
function Welcome({ name }) {
  return /* @__PURE__ */ jsxs("div", { children: [
    "Welcome, ",
    name,
    "!"
  ] });
}
const result = calculate(1, 2);
const greeting = greet("World");
console.log(`Result: ${result}`);
console.log(`Greeting: ${greeting.message}`);
//# sourceMappingURL=cli.tsx.js.map
