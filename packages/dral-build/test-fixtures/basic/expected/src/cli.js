#!/usr/bin/env node

import { calculate } from "./index.js";
import { greet } from "./greeting.js";
import { jsxs } from "react/jsx-runtime";
var result = calculate(1, 2);
var greeting = greet("World");
console.log(`Result: ${result}`);
console.log(`Greeting: ${greeting.message}`);
