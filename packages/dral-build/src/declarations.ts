import { glob } from "glob";
import type { PackageJson } from "package-json";
import { dirname, join } from "node:path";
import { access, copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { emitProjectDeclarations } from "#incubator/project-declarations.ts";
import { declarationSpecifiers, rewriteDeclarationImports } from "./rewrite-imports.ts";
import { resolveSpecifier } from "./reach.ts";
import type { MapSpecifier } from "./index.ts";
import { declarationNameFor, isCodeFile } from "./output-names.ts";

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Generate the .d.ts files for the build output: tsc with the project's own
 * tsconfig (see the incubator module), then the same .ts -> .js import
 * rewrite the compiled JavaScript gets.
 *
 * Then ship the hand-written .d.ts files the declarations reach. tsc writes
 * a .d.ts for every source file, but never copies a hand-written one, and
 * the JavaScript does not reach one imported only for its types (stripping
 * blanks type imports out). So every relative and #imports specifier in the
 * declarations is followed: to the .d.ts itself, or for `./x.js` to
 * `./x.d.ts` (.mjs to .d.mts). One already in the output is
 * fine, one in the package is copied (and followed in turn), and one that
 * is nowhere fails the build: the published types would point at nothing.
 */
export async function generateDeclarations(
  packageDir: string,
  outDir: string,
  discoveredFiles: string[],
  packageJson: PackageJson,
  mapSpecifier: MapSpecifier,
): Promise<void> {
  await emitProjectDeclarations(packageDir, outDir, discoveredFiles);

  // tsc names a declaration after its source (hello.ts: hello.d.ts); the
  // output names it after the compiled file, as TypeScript looks for it
  // (hello.ts.js: hello.ts.d.ts). That includes files only imported for
  // their types, which tsc writes declarations for too. A .d.ts the package
  // has itself (a "types" entry, copied) keeps its name.
  const sourcesFor: Record<string, string[]> = {
    ".d.ts": [".ts", ".tsx", ".js", ".jsx"],
    ".d.mts": [".mts", ".mjs"],
  };
  for (const fromTsc of await glob("**/*.d.{ts,mts}", { cwd: outDir, posix: true })) {
    const extension = /\.d\.[mc]?ts$/.exec(fromTsc)?.[0];
    if (extension === undefined) continue;
    const stem = fromTsc.slice(0, -extension.length);
    if (await exists(join(packageDir, fromTsc))) continue;
    for (const sourceExtension of sourcesFor[extension] ?? []) {
      if (!(await exists(join(packageDir, stem + sourceExtension)))) continue;
      const declaration = declarationNameFor(stem + sourceExtension);
      if (declaration !== fromTsc) await rename(join(outDir, fromTsc), join(outDir, declaration));
      break;
    }
  }

  const queue = await glob("**/*.d.{ts,mts,cts}", { cwd: outDir, posix: true });
  const seen = new Set(queue);
  for (let dtsFile = queue.shift(); dtsFile !== undefined; dtsFile = queue.shift()) {
    const dtsPath = join(outDir, dtsFile);
    const content = await readFile(dtsPath, "utf-8");
    await writeFile(dtsPath, rewriteDeclarationImports(content, dtsFile, mapSpecifier), "utf-8");

    // Followed as written, before the rewrite: a bare specifier is not a
    // file of this package, also when mapSpecifier made it a relative path
    for (const specifier of declarationSpecifiers(content, dtsFile)) {
      for (const target of resolveSpecifier(specifier.value, dtsFile, packageJson)) {
        if (target.startsWith("../")) continue;

        // A .d.ts as it is; code by its output's declaration (./x.ts:
        // x.ts.d.ts), and ./x.js meaning a hand-written x.d.ts beside it
        let declaration: string;
        if (/\.d\.[mc]?ts$/.test(target)) {
          declaration = target;
        } else if (isCodeFile(target)) {
          declaration = declarationNameFor(target);
        } else {
          continue;
        }

        if (seen.has(declaration)) continue;
        seen.add(declaration);
        if (await exists(join(outDir, declaration))) continue;
        if (await exists(join(packageDir, declaration))) {
          await mkdir(dirname(join(outDir, declaration)), { recursive: true });
          await copyFile(join(packageDir, declaration), join(outDir, declaration));
          queue.push(declaration);
          continue;
        }
        throw new Error(
          `${dtsFile}: imports "${specifier.value}", which has no declarations in the package (looked for ${declaration})`,
        );
      }
    }
  }
}
