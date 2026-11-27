import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { glob } from "glob";
import { basename, dirname, join, relative } from "node:path";
import { access, readFile, rm, writeFile } from "node:fs/promises";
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

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The tsconfig.json nearest to a source file: in its own folder, or the first
 * one above it, without leaving the package.
 */
async function findNearestTsconfig(packageDir: string, file: string): Promise<string | null> {
  let dir = dirname(join(packageDir, file));
  while (!relative(packageDir, dir).startsWith("..")) {
    const candidate = join(dir, "tsconfig.json");
    if (await exists(candidate)) {
      return candidate;
    }
    if (dir === packageDir) {
      break;
    }
    dir = dirname(dir);
  }
  return null;
}

interface Diagnostic {
  /** The file tsc points at, or null when it points at nothing (e.g. TS5083, TS6053) */
  file: string | null;
  text: string;
}

/**
 * Split tsc's `--pretty false` output into diagnostics. A diagnostic starts
 * with `file(line,col): error TS…` or `error TS…`; indented lines after it
 * belong to it.
 */
function parseDiagnostics(output: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const line of output.split("\n")) {
    const located = line.match(/^(?<file>.+?)\(\d+,\d+\): (?:error|warning) TS\d+: /);
    if (located) {
      diagnostics.push({ file: located.groups!.file!, text: line });
    } else if (/^(?:error|warning) TS\d+: /.test(line)) {
      diagnostics.push({ file: null, text: line });
    } else if (line.trim() !== "" && diagnostics.length > 0) {
      diagnostics.at(-1)!.text += `\n${line}`;
    }
  }
  return diagnostics;
}

/**
 * Type errors (diagnostics in source files) do not stop the build: tsc still
 * writes declarations. Anything else means tsc could not load the project as
 * configured: a tsconfig it cannot read or parse, an unknown option, a file
 * or type library it cannot find.
 */
function isFatal(diagnostic: Diagnostic): boolean {
  return diagnostic.file === null || diagnostic.file.endsWith(".json");
}

/**
 * Run tsc for the files that share one tsconfig. It runs on a temporary
 * config next to that tsconfig which extends it, so every setting comes from
 * the project (paths, `${configDir}` and @types lookup resolve as they do for
 * the project itself), and only the options that decide what is written
 * where are overridden.
 */
async function emitDeclarationsFor(
  tscPath: string,
  packageDir: string,
  outDir: string,
  tsconfig: string,
  files: string[],
): Promise<void> {
  const configDir = dirname(tsconfig);
  const generated = join(configDir, `tsconfig.dral-build-${randomUUID()}.json`);
  const config = {
    extends: `./${basename(tsconfig)}`,
    files: files.map((file) => relative(configDir, join(packageDir, file))),
    include: [],
    compilerOptions: {
      noEmit: false,
      declaration: true,
      emitDeclarationOnly: true,
      outDir,
      declarationDir: outDir,
      rootDir: packageDir,
      // Type errors must not block the declarations
      noEmitOnError: false,
      composite: false,
      incremental: false,
    },
  };

  let output = "";
  let failure: unknown = null;
  try {
    await writeFile(generated, JSON.stringify(config, null, 2), "utf-8");
    const result = await execFileAsync(tscPath, ["-p", generated, "--pretty", "false"], {
      cwd: packageDir,
      maxBuffer: 64 * 1024 * 1024,
    });
    output = result.stdout;
  } catch (error) {
    // tsc exits non-zero for type errors too; its diagnostics are on stdout
    failure = error;
    output =
      typeof error === "object" && error != null && "stdout" in error
        ? String(error.stdout)
        : "";
  } finally {
    await rm(generated, { force: true });
  }

  const diagnostics = parseDiagnostics(output);
  const tsconfigName = relative(packageDir, tsconfig);

  const fatal = diagnostics.filter(isFatal);
  if (fatal.length > 0) {
    throw new Error(
      `tsc could not load the project for ${tsconfigName}:\n${fatal.map((d) => d.text).join("\n")}`,
    );
  }
  if (failure != null && diagnostics.length === 0) {
    // tsc failed without saying why in diagnostics (crashed, could not start)
    const message = failure instanceof Error ? failure.message : String(failure);
    throw new Error(`tsc failed for ${tsconfigName}: ${message}`);
  }
  if (diagnostics.length > 0) {
    console.warn(
      `⚠ Type errors in ${tsconfigName} (declarations are still written):\n${diagnostics.map((d) => d.text).join("\n")}`,
    );
  }
}

/**
 * Generate TypeScript declaration files (.d.ts) for a package, using the
 * package's own tsconfig files. Only generates declarations for the provided
 * source files (respects files field filtering).
 */
export async function generateDeclarations(
  packageDir: string,
  outDir: string,
  discoveredFiles: string[],
): Promise<void> {
  const sourceFiles = discoveredFiles.filter(
    (f) => (f.endsWith(".ts") || f.endsWith(".tsx")) && !f.endsWith(".d.ts"),
  );

  if (sourceFiles.length === 0) {
    return;
  }

  const tscPath = await findTsc(packageDir);

  // Group the files by the tsconfig that governs them
  const filesByTsconfig = new Map<string, string[]>();
  for (const file of sourceFiles) {
    const tsconfig = await findNearestTsconfig(packageDir, file);
    if (tsconfig === null) {
      throw new Error(
        `No tsconfig.json found for ${file} (looked in its folder and every folder above it up to the package root)`,
      );
    }
    filesByTsconfig.set(tsconfig, [...(filesByTsconfig.get(tsconfig) ?? []), file]);
  }

  for (const [tsconfig, files] of filesByTsconfig) {
    await emitDeclarationsFor(tscPath, packageDir, outDir, tsconfig, files);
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

  // Every source file must have its declaration: package.json "types" points at them
  const missingDeclarations: string[] = [];
  for (const sourceFile of sourceFiles) {
    const expectedPath = join(outDir, sourceFile.replace(/\.tsx?$/, ".d.ts"));
    if (!(await exists(expectedPath))) {
      missingDeclarations.push(sourceFile);
    }
  }

  if (missingDeclarations.length > 0) {
    throw new Error(`No declarations were written for: ${missingDeclarations.join(", ")}`);
  }
}
