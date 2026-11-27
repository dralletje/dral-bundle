import { formatName } from "./utils.js";
function greetUser(user) {
  return `Hello, ${formatName(user)}!`;
}
export {
  greetUser
};
