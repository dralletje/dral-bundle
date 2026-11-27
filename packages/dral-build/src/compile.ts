import * as esbuild from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname, extname, relative, resolve, sep, posix } from 'node:path';
import { rewriteUrlReferences, checkDynamicImports } from './url-references.ts';
import { resolveSpecifier, checkReachedFile } from './reach.ts';
import type { MapSpecifier } from './index.ts';

/**
 * esbuild plugin that rewrites .ts/.tsx import paths to .js
 * and marks all imports as external (no bundling).
 * 
 * By using bundle:true + this plugin, esbuild's AST parser
 * finds all imports (static, dynamic, require, re-exports)
 * and we rewrite them properly — no regex needed. Every specifier it sees
 * is pushed to `specifiers`, so the build can follow them.
 *
 * Imports a loader plugin (earlier in the list) resolves never get here, so
 * a file a loader inlines is not followed.
 *
 * A bare specifier `mapSpecifier` maps is written as it returns, and not
 * pushed: it is not a file of this package.
 */
function rewritePathsPlugin(specifiers: string[], fromFile: string, mapSpecifier: MapSpecifier): esbuild.Plugin {
  return {
  name: 'rewrite-ts-paths',
  setup(build) {
    // Bare specifiers the caller points elsewhere
    build.onResolve({ filter: /^[^.#]/ }, (args) => {
      if (args.kind === 'entry-point') return;
      const mapped = mapSpecifier(args.path, fromFile);
      if (mapped === undefined) return;
      return { path: mapped, external: true };
    });
    // Rewrite .ts/.tsx imports to .js and mark external
    build.onResolve({ filter: /\.tsx?$/ }, (args) => {
      if (args.kind === 'entry-point') return;
      specifiers.push(args.path);
      return {
        path: args.path.replace(/\.tsx?$/, '.js'),
        external: true,
      };
    });
    // Mark all other non-entry imports as external too
    build.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === 'entry-point') return;
      specifiers.push(args.path);
      return { path: args.path, external: true };
    });
  },
  };
}

/**
 * Compile a single file from the package directory to the output directory.
 * Returns the package files it references (imports and new URL targets),
 * checked to exist, for the build to follow. A copied file references none.
 */
export async function compileFile(
  filePath: string,
  packageDir: string,
  outDir: string,
  packageJson: any,
  target: string = 'esnext',
  extraPlugins: esbuild.Plugin[] = [],
  mapSpecifier: MapSpecifier = () => undefined,
): Promise<string[]> {
  const fullPath = join(packageDir, filePath);
  const ext = extname(filePath);

  // Determine output filename
  let outputFileName = filePath;
  if ((ext === '.ts' || ext === '.tsx') && !filePath.endsWith('.d.ts')) {
    outputFileName = filePath.replace(/\.tsx?$/, '.js');
  } else if (ext === '.jsx') {
    outputFileName = filePath.replace(/\.jsx$/, '.js');
  }

  const outputPath = join(outDir, outputFileName);

  // Ensure output directory exists
  await mkdir(dirname(outputPath), { recursive: true });

  // Compilable file types: use esbuild.build() with resolve plugin
  const compilable = new Set(['.ts', '.tsx', '.jsx', '.js', '.mjs', '.cjs']);
  // A hand-written .d.ts (a "types" entry, say) is copied as it is
  if (compilable.has(ext) && !filePath.endsWith('.d.ts')) {
    // Detect shebang before esbuild processes the file (esbuild strips shebangs)
    const raw = await readFile(fullPath, 'utf-8');
    checkDynamicImports(raw, filePath);
    const shebangMatch = raw.match(/^#!.*\n/);

    // Detect "use client" / "use server" directives (React Server Components)
    // These may appear after a shebang line
    const directiveMatch = raw.match(/^(?:#!.*\n)?(?<directive>['"]use (?:client|server)['"];?\s*\n)/);
    const directive = directiveMatch?.groups?.directive ?? null;

    const specifiers: string[] = [];
    const result = await esbuild.build({
      entryPoints: [fullPath],
      // Paths esbuild writes into output (e.g. source maps) are relative to
      // this, so the output does not depend on where dral-build is run from
      absWorkingDir: packageDir,
      bundle: true,
      write: false,
      format: 'esm',
      target,
      jsx: 'automatic',
      sourcemap: 'external',
      outfile: outputPath,
      plugins: [...extraPlugins, rewritePathsPlugin(specifiers, filePath, mapSpecifier)],
    });

    // Extract outputs
    let compiledCode = '';
    let sourceMapContent = '';
    for (const file of result.outputFiles) {
      if (file.path.endsWith('.map')) {
        sourceMapContent = file.text;
      } else {
        compiledCode = file.text;
      }
    }

    // Strip esbuild's entry point comment (e.g., "// src/index.ts\n")
    // It may appear after a shebang and/or a "use client"/"use server" directive
    compiledCode = compiledCode.replace(/^(?:#!.*\n\n?)?(?:['"]use (?:client|server)['"];?\s*\n)?\/\/ .+\n/, (match) => {
      // Keep the shebang and directive if present, just strip the comment
      const shebangLine = match.match(/^#!.*\n\n?/);
      const directiveLine = match.match(/['"]use (?:client|server)['"];?\s*\n/);
      return (shebangLine ? shebangLine[0] : '') + (directiveLine ? directiveLine[0] : '');
    });

    // Re-add shebang if it was present in the source but esbuild stripped it
    if (shebangMatch && !compiledCode.startsWith('#!')) {
      compiledCode = shebangMatch[0] + compiledCode;
    }

    // Re-add "use client" / "use server" directive if it was present
    // but only if esbuild stripped it (esbuild usually preserves directives)
    if (directive) {
      const hasDirective = /^(?:#!.*\n)?['"]use (?:client|server)['"]/.test(compiledCode);
      if (!hasDirective) {
        if (shebangMatch) {
          const shebangEnd = compiledCode.indexOf('\n') + 1;
          compiledCode = compiledCode.slice(0, shebangEnd) + directive + compiledCode.slice(shebangEnd);
        } else {
          compiledCode = directive + compiledCode;
        }
      }
    }

    const urls = await rewriteUrlReferences(compiledCode, filePath, packageDir);
    compiledCode = urls.code;

    await writeFile(outputPath, compiledCode, 'utf-8');

    if (sourceMapContent) {
      // esbuild writes each source relative to where the output file is on
      // this machine, which leaves the output folder (and with --out
      // elsewhere names this machine's folders). The source is embedded
      // (sourcesContent), so point at it where it would sit in the output,
      // next to its compiled file: "cli.ts" for cli.js.
      const sourceMap = JSON.parse(sourceMapContent);
      sourceMap.sources = sourceMap.sources.map((source: string) => {
        const inPackage = relative(packageDir, resolve(dirname(outputPath), source)).split(sep).join(posix.sep);
        return posix.relative(posix.dirname(outputFileName), inPackage);
      });
      await writeFile(outputPath + '.map', JSON.stringify(sourceMap), 'utf-8');
    }

    const references: string[] = [...urls.targets];
    for (const specifier of specifiers) {
      for (const reference of resolveSpecifier(specifier, filePath, packageJson)) {
        await checkReachedFile(packageDir, reference, `${filePath}: import "${specifier}" points at`);
        references.push(reference);
      }
    }
    return references;
  }

  // All other files: copy as-is
  const content = await readFile(fullPath);
  await writeFile(outputPath, content);
  return [];
}
