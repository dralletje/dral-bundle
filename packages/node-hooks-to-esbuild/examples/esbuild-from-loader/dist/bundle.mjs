// node-esm-loader:/workspace/dral-bundle/packages/node-esm-loader-to-esbuild/examples/shared/greeting.txt
var greeting_default = "Hello from a text file!";

// examples/esbuild-from-loader/app.ts
console.log("=== esbuild from ESM Loader Example ===");
console.log("Loaded text:", greeting_default);
console.log("Type:", typeof greeting_default);
