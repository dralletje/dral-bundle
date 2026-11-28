/**
 * The file Node runs in place of a source file, in the output: the source's
 * full name plus `.js` (`hello.ts` to `hello.ts.js`, `view.tsx` to
 * `view.tsx.js`). JavaScript Node runs as it is (.js, .mjs), declarations
 * and everything else keep their name. (CommonJS is not supported: see
 * isCommonJsFile.)
 */
export function outputNameFor(file: string): string {
  if (/\.d\.[mc]?ts$/.test(file)) return file;
  if (/\.(ts|tsx|jsx|mts)$/.test(file)) return `${file}.js`;
  return file;
}

/**
 * The declaration file for a code file's output, next to it as TypeScript
 * looks for it: `hello.ts.js` has `hello.ts.d.ts`, `x.mjs` has `x.d.mts`.
 */
export function declarationNameFor(file: string): string {
  if (/\.d\.[mc]?ts$/.test(file)) return file;
  const output = outputNameFor(file);
  if (output.endsWith(".mjs"))
    return output.slice(0, -".mjs".length) + ".d.mts";
  return output.replace(/\.js$/, ".d.ts");
}

/**
 * A CommonJS source (.cjs, .cts): the build refuses it. It writes ESM only,
 * as Node runs it: `"type": "module"`, import and export.
 */
export function isCommonJsFile(file: string): boolean {
  return /\.c[jt]s$/.test(file) && !file.endsWith(".d.cts");
}

/** Code the build compiles (as opposed to copying it as it is). CommonJS counts, to be refused. */
export function isCodeFile(file: string): boolean {
  return /\.([mc]?[jt]s|[jt]sx)$/.test(file) && !/\.d\.[mc]?ts$/.test(file);
}

/**
 * The format Node gives a file in a `"type": "module"` package without
 * loaders, or undefined when Node has none (it refuses the file with
 * ERR_UNKNOWN_FILE_EXTENSION, as for a .tsx).
 */
export function defaultFormat(file: string): string | undefined {
  if (/\.(ts|mts)$/.test(file)) return "module-typescript";
  if (/\.(js|mjs)$/.test(file)) return "module";
  if (file.endsWith(".json")) return "json";
  if (file.endsWith(".wasm")) return "wasm";
  return undefined;
}
