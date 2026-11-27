import { glob } from "glob";
import { dirname, join } from "node:path";
import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { emitProjectDeclarations } from "#incubator/project-declarations.ts";
import { declarationSpecifiers, rewriteDeclarationImports } from "./rewrite-imports.ts";
import { resolveSpecifier } from "./reach.ts";
import type { MapSpecifier } from "./index.ts";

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
 * the JavaScript does not reach one imported only for its types (esbuild
 * drops type imports). So every relative and #imports specifier in the
 * declarations is followed: to the .d.ts itself, or for `./x.js` to
 * `./x.d.ts` (.mjs to .d.mts, .cjs to .d.cts). One already in the output is
 * fine, one in the package is copied (and followed in turn), and one that
 * is nowhere fails the build: the published types would point at nothing.
 */
export async function generateDeclarations(
  packageDir: string,
  outDir: string,
  discoveredFiles: string[],
  packageJson: any,
  mapSpecifier: MapSpecifier,
): Promise<void> {
  await emitProjectDeclarations(packageDir, outDir, discoveredFiles);

  const queue = await glob("**/*.d.ts", { cwd: outDir, posix: true });
  const seen = new Set(queue);
  while (queue.length > 0) {
    const dtsFile = queue.shift()!;
    const dtsPath = join(outDir, dtsFile);
    const content = await readFile(dtsPath, "utf-8");
    await writeFile(dtsPath, rewriteDeclarationImports(content, dtsFile, mapSpecifier), "utf-8");

    // Followed as written, before the rewrite: a bare specifier is not a
    // file of this package, also when mapSpecifier made it a relative path
    for (const specifier of declarationSpecifiers(content, dtsFile)) {
      for (const target of resolveSpecifier(specifier.value, dtsFile, packageJson)) {
        if (target.startsWith("../")) continue;

        let declaration: string;
        if (/\.d\.[mc]?ts$/.test(target)) {
          declaration = target;
        } else if (/\.tsx?$/.test(target)) {
          declaration = target.replace(/\.tsx?$/, ".d.ts");
        } else if (target.endsWith(".js")) {
          declaration = target.replace(/\.js$/, ".d.ts");
        } else if (target.endsWith(".mjs")) {
          declaration = target.replace(/\.mjs$/, ".d.mts");
        } else if (target.endsWith(".cjs")) {
          declaration = target.replace(/\.cjs$/, ".d.cts");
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
