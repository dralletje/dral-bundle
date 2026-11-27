import { add, multiply } from "./utils/helpers.js";
import { greet } from "./greeting.js";
function calculate(a, b) {
  return add(a, multiply(b, 2));
}
export {
  calculate,
  greet
};
