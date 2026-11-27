import { glob } from "glob";
import { join } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { emitProjectDeclarations } from "#incubator/project-declarations.ts";
import { rewriteImportPaths } from "./rewrite-imports.ts";

/**
 * Generate the .d.ts files for the build output: tsc with the project's own
 * tsconfig (see the incubator module), then the same .ts -> .js import
 * rewrite the compiled JavaScript gets.
 */
export async function generateDeclarations(
  packageDir: string,
  outDir: string,
  discoveredFiles: string[],
): Promise<void> {
  await emitProjectDeclarations(packageDir, outDir, discoveredFiles);

  const generatedDtsFiles = await glob("**/*.d.ts", { cwd: outDir });
  for (const dtsFile of generatedDtsFiles) {
    const dtsPath = join(outDir, dtsFile);
    const content = await readFile(dtsPath, "utf-8");
    await writeFile(dtsPath, rewriteImportPaths(content), "utf-8");
  }
}
