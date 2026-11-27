#!/usr/bin/env node
import { add, multiply, greet } from "#workspace/utils-lib";
var sum = add(3, 4);
var product = multiply(5, 6);
var greeting = greet("Bundle Test");
console.log(greeting);
console.log(`3 + 4 = ${sum}`);
console.log(`5 * 6 = ${product}`);
console.log("Bundle test completed successfully!");
