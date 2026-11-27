import { add, multiply, greet } from "utils-lib";

const sum = add(3, 4);
const product = multiply(5, 6);
const greeting = greet("Bundle Test");

console.log(greeting);
console.log(`3 + 4 = ${sum}`);
console.log(`5 * 6 = ${product}`);
console.log("Bundle test completed successfully!");
