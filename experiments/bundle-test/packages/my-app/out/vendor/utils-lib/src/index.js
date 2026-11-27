import { sum, product, square } from "../../math-core/src/index.js";
function add(a, b) {
  return sum(a, b);
}
function multiply(a, b) {
  return product(a, b);
}
function squareOf(n) {
  return square(n);
}
function greet(name) {
  return `Hello, ${name}! Welcome to the bundle test.`;
}
export {
  add,
  greet,
  multiply,
  squareOf
};
