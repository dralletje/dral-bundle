import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
async function resolve(specifier, context, nextResolve) {
  const result = await nextResolve(specifier, context);
  if (context.importAttributes.type === "text") {
    return {
      ...result,
      importAttributes: { type: "text" }
    };
  }
  return result;
}
async function load(url, context, nextLoad) {
  if (context.importAttributes.type === "text") {
    const filePath = fileURLToPath(url);
    const source = await readFile(filePath, "utf-8");
    return {
      format: "module",
      source: `export default ${JSON.stringify(source.trim())};
`,
      shortCircuit: true
    };
  }
  return nextLoad(url, context);
}
export {
  load,
  resolve
};
