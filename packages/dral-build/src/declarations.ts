import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { glob } from "glob";
import { join } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { rewriteImportPaths } from "./rewrite-imports.ts";

const execFileAsync = promisify(execFile);

/**
 * Find the tsc executable in the following order:
 * 1. packageDir/node_modules/.bin/tsc
 * 2. project's node_modules/.bin/tsc
 * 3. just 'tsc' (hoping it's on PATH)
 */
async function findTsc(packageDir: string): Promise<string> {
  const candidates = [
    join(packageDir, "node_modules", ".bin", "tsc"),
    join(process.cwd(), "node_modules", ".bin", "tsc"),
    "tsc",
  ];

  for (const candidate of candidates) {
    try {
      // Try to execute with --version to check if it exists
      await execFileAsync(candidate, ["--version"]);
      return candidate;
    } catch {
      // Continue to next candidate
    }
  }

  throw new Error("tsc not found (install typescript as a devDependency)");
}

/**
 * Generate TypeScript declaration files (.d.ts) for a package.
 * Only generates declarations for the provided source files (respects files field filtering).
 */
export async function generateDeclarations(
  packageDir: string,
  outDir: string,
  discoveredFiles: string[],
  strictDeclarations: boolean = false,
): Promise<void> {
  try {
    // Find tsc executable
    let tscPath: string;
    try {
      tscPath = await findTsc(packageDir);
    } catch (error) {
      console.warn(
        `⚠ Declaration generation skipped: tsc not found (install typescript as a devDependency)`,
      );
      return;
    }

    // Filter to only .ts and .tsx files from the discovered files
    const sourceFiles = discoveredFiles.filter(
      (f) => f.endsWith(".ts") || f.endsWith(".tsx"),
    );

    if (sourceFiles.length === 0) {
      return;
    }

    // Build the full paths for tsc
    const filePaths = sourceFiles.map((file) => join(packageDir, file));

    // Run tsc with the specified flags
    const args = [
      "--emitDeclarationOnly",
      "--declaration",
      "--outDir",
      outDir,
      "--rootDir",
      packageDir,
      "--jsx",
      "react-jsx",
      "--moduleResolution",
      "bundler",
      "--module",
      "esnext",
      "--target",
      "esnext",
      "--allowImportingTsExtensions",
      "--skipLibCheck",
      /// TODO I think we shouldn't ignoreConfig because `lib`, `target`, and `types` actually influence this...
      /// .... or require top-level types? (--isolatedDeclarations)
      /// .... How does Deno do this for JSR?
      "--ignoreConfig",
      // Since TypeScript 6 `types` defaults to [], and with the package's own
      // tsconfig ignored nothing would load @types/node. "*" restores the old
      // behaviour: every installed @types package is visible.
      "--types",
      "*",
      "--resolveJsonModule",
      ...filePaths,
    ];

    try {
      await execFileAsync(tscPath, args);
    } catch (error) {
      // tsc exits non-zero on type errors but still writes .d.ts files, so we
      // show its diagnostics and carry on. Files it could not emit are caught
      // by the missing-declarations check below.
      const diagnostics =
        typeof error === "object" && error != null && "stdout" in error
          ? String(error.stdout).trim()
          : "";
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`⚠ tsc reported errors while generating declarations:\n${diagnostics || message}`);
    }

    // Rewrite import paths in generated .d.ts files from .ts to .js
    const generatedDtsFiles = await glob("**/*.d.ts", {
      cwd: outDir,
    });

    for (const dtsFile of generatedDtsFiles) {
      const dtsPath = join(outDir, dtsFile);
      const content = await readFile(dtsPath, "utf-8");
      const rewritten = rewriteImportPaths(content);
      await writeFile(dtsPath, rewritten, "utf-8");
    }

    // Check that all source files got declarations
    const missingDeclarations: string[] = [];
    for (const sourceFile of sourceFiles) {
      const expectedDts = sourceFile.replace(/\.tsx?$/, ".d.ts");
      const expectedPath = join(outDir, expectedDts);
      try {
        await readFile(expectedPath);
      } catch {
        missingDeclarations.push(sourceFile);
      }
    }

    if (missingDeclarations.length > 0) {
      const fileList = missingDeclarations.join(", ");
      if (strictDeclarations) {
        throw new Error(`Declaration generation failed for: ${fileList}`);
      } else {
        console.warn(`⚠ Missing declarations for: ${fileList}`);
      }
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    if (strictDeclarations) {
      throw new Error(`Declaration generation failed: ${errorMessage}`);
    }
    console.warn(`⚠ Declaration generation skipped: ${errorMessage}`);
  }
}
