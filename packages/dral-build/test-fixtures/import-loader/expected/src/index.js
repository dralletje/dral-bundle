var greeting_default = "Hello from a text file!";

// test-fixtures/import-loader/input/src/index.ts
function getGreeting() {
  return greeting_default;
}
export {
  getGreeting
};
