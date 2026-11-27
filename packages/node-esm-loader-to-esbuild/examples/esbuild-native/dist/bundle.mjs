// text-import:/workspace/dral-bundle/packages/node-esm-loader-to-esbuild/examples/shared/greeting.txt
var greeting_default = "Hello from a text file!";

// examples/esbuild-native/app.ts
console.log("=== esbuild Native Plugin Example ===");
console.log("Loaded text:", greeting_default);
console.log("Type:", typeof greeting_default);
