/**
 * Write .d.ts files for a package's TypeScript and JavaScript sources with
 * tsc, driven by the project's own tsconfig files. JavaScript gets inferred
 * declarations (from the code and its JSDoc).
 *
 * Each file uses its nearest tsconfig.json (up to the package root). A file
 * without one gets the default: @dral/tsconfig/modern. Type errors are
 * warnings; a project tsc cannot load, or a source file left without a .d.ts,
 * throws.
 *
 * Incubator module: standalone, used only by dral-build so far.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { basename, dirname, join, relative } from "node:path";
import { access, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as v from "valibot";

const execFileAsync = promisify(execFile);

/** The part of a package.json that says where the tsc of a package is. */
const binSchema = v.looseObject({
  bin: v.optional(v.union([v.string(), v.record(v.string(), v.string())])),
});

/** The tsc script of the typescript package whose package.json is at this URL. */
async function tscOf(packageJsonUrl: string): Promise<string> {
  const packageJsonPath = fileURLToPath(packageJsonUrl);
  const parsed: unknown = JSON.parse(await readFile(packageJsonPath, "utf-8"));
  const result = v.safeParse(binSchema, parsed);
  const field = result.success ? result.output.bin : undefined;
  const bin = typeof field === "string" ? field : field?.tsc;
  if (bin === undefined) {
    throw new Error(`${packageJsonPath} has no tsc in "bin"`);
  }
  return join(dirname(packageJsonPath), bin);
}

/**
 * The tsc script to run, a JavaScript file (run with this Node, so it needs
 * no executable bit or PATH):
 * 1. The package's own typescript, as it resolves from the package: the
 *    version its code, tsconfig and @types are written for.
 * 2. Otherwise the typescript dral-build depends on, so a package without
 *    one still gets declarations.
 */
async function findTsc(packageDir: string): Promise<string> {
  try {
    const fromPackage = createRequire(join(packageDir, "package.json")).resolve("typescript/package.json");
    return await tscOf(pathToFileURL(fromPackage).href);
  } catch {
    return tscOf(import.meta.resolve("typescript/package.json"));
  }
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
    const file = line.match(/^(?<file>.+?)\(\d+,\d+\): (?:error|warning) TS\d+: /)?.groups?.file;
    const last = diagnostics.at(-1);
    if (file !== undefined) {
      diagnostics.push({ file, text: line });
    } else if (/^(?:error|warning) TS\d+: /.test(line)) {
      diagnostics.push({ file: null, text: line });
    } else if (line.trim() !== "" && last !== undefined) {
      last.text += `\n${line}`;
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
 * The config for files without a tsconfig: @dral/tsconfig/modern, resolved
 * from this package (the package being built need not have it installed),
 * so tsc gets an absolute path to extend.
 */
function defaultTsconfig(): string {
  return fileURLToPath(import.meta.resolve("@dral/tsconfig/modern"));
}

/** Where tsc writes the declaration of a source file. */
function declarationPath(file: string): string {
  return file
    .replace(/\.mjs$/, ".d.mts")
    .replace(/\.cjs$/, ".d.cts")
    .replace(/\.(tsx?|jsx?)$/, ".d.ts");
}

/**
 * Run tsc for the files that share one tsconfig. It runs on a temporary
 * config next to that tsconfig which extends it, so every setting comes from
 * the project (paths, `${configDir}` and @types lookup resolve as they do for
 * the project itself), and only the options that decide what is written
 * where are overridden. With `tsconfig` null (files without one), it runs at
 * the package root on the default: @dral/tsconfig/modern, as it is (JSX
 * preserved, its types from each file's @jsxImportSource pragma).
 */
async function emitDeclarationsFor(
  tscPath: string,
  packageDir: string,
  outDir: string,
  tsconfig: string | null,
  files: string[],
): Promise<void> {
  const configDir = tsconfig === null ? packageDir : dirname(tsconfig);
  const generated = join(configDir, `tsconfig.dral-build-${crypto.randomUUID()}.json`);
  const config = {
    extends: tsconfig === null ? defaultTsconfig() : `./${basename(tsconfig)}`,
    files: files.map((file) => relative(configDir, join(packageDir, file))),
    include: [],
    compilerOptions: {
      // JavaScript sources get inferred declarations too
      allowJs: true,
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
  {
    // The temporary config goes when tsc is done, written or not
    await using _generatedConfig = {
      async [Symbol.asyncDispose]() {
        await rm(generated, { force: true });
      },
    };
    try {
      await writeFile(generated, JSON.stringify(config, null, 2), "utf-8");
      const result = await execFileAsync(process.execPath, [tscPath, "-p", generated, "--pretty", "false"], {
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
    }
  }

  const diagnostics = parseDiagnostics(output);
  const tsconfigName = tsconfig === null ? "the default config (@dral/tsconfig/modern)" : relative(packageDir, tsconfig);

  const fatal = diagnostics.filter(isFatal);
  if (fatal.length > 0) {
    throw new Error(
      `tsc could not load the project for ${tsconfigName}:\n${fatal.map((d) => d.text).join("\n")}`,
    );
  }
  if (failure != null && diagnostics.length === 0) {
    // tsc failed without saying why in diagnostics (crashed, could not start)
    const message = failure instanceof Error ? failure.message : String(failure);
    throw new Error(`tsc failed for ${tsconfigName}: ${message}`, { cause: failure });
  }
  if (diagnostics.length > 0) {
    console.warn(
      `⚠ Type errors in ${tsconfigName} (declarations are still written):\n${diagnostics.map((d) => d.text).join("\n")}`,
    );
  }
}

/**
 * Write a .d.ts into outDir for every TypeScript or JavaScript file among
 * `files` (paths relative to packageDir), keeping their layout relative to
 * packageDir. Other files in the list are ignored.
 */
export async function emitProjectDeclarations(
  packageDir: string,
  outDir: string,
  files: string[],
): Promise<void> {
  const sourceFiles = files.filter(
    (f) => /\.(tsx?|jsx?|mjs|cjs)$/.test(f) && !/\.d\.[mc]?ts$/.test(f),
  );

  if (sourceFiles.length === 0) {
    return;
  }

  const tscPath = await findTsc(packageDir);

  // Group the files by the tsconfig that governs them (null: the default,
  // for files without one)
  const filesByTsconfig = new Map<string | null, string[]>();
  for (const file of sourceFiles) {
    const tsconfig = await findNearestTsconfig(packageDir, file);
    filesByTsconfig.set(tsconfig, [...(filesByTsconfig.get(tsconfig) ?? []), file]);
  }

  for (const [tsconfig, governedFiles] of filesByTsconfig) {
    await emitDeclarationsFor(tscPath, packageDir, outDir, tsconfig, governedFiles);
  }

  // Every source file must have its declaration: whoever asked for them will point at them
  const missingDeclarations: string[] = [];
  for (const sourceFile of sourceFiles) {
    const expectedPath = join(outDir, declarationPath(sourceFile));
    if (!(await exists(expectedPath))) {
      missingDeclarations.push(sourceFile);
    }
  }

  if (missingDeclarations.length > 0) {
    throw new Error(`No declarations were written for: ${missingDeclarations.join(", ")}`);
  }
}
