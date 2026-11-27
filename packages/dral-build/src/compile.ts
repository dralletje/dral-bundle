import * as esbuild from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { rewriteUrlReferences } from './url-references.ts';

/**
 * esbuild plugin that rewrites .ts/.tsx import paths to .js
 * and marks all imports as external (no bundling).
 * 
 * By using bundle:true + this plugin, esbuild's AST parser
 * finds all imports (static, dynamic, require, re-exports)
 * and we rewrite them properly — no regex needed.
 */
const rewritePathsPlugin: esbuild.Plugin = {
  name: 'rewrite-ts-paths',
  setup(build) {
    // Rewrite .ts/.tsx imports to .js and mark external
    build.onResolve({ filter: /\.tsx?$/ }, (args) => {
      if (args.kind === 'entry-point') return;
      return {
        path: args.path.replace(/\.tsx?$/, '.js'),
        external: true,
      };
    });
    // Mark all other non-entry imports as external too
    build.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === 'entry-point') return;
      return { path: args.path, external: true };
    });
  },
};

/**
 * Compile a single file from the package directory to the output directory
 */
export async function compileFile(
  filePath: string,
  packageDir: string,
  outDir: string,
  buildFiles: ReadonlySet<string>,
  target: string = 'esnext',
  extraPlugins: esbuild.Plugin[] = [],
): Promise<void> {
  const fullPath = join(packageDir, filePath);
  const ext = extname(filePath);

  // Determine output filename
  let outputFileName = filePath;
  if (ext === '.ts' || ext === '.tsx') {
    outputFileName = filePath.replace(/\.tsx?$/, '.js');
  } else if (ext === '.jsx') {
    outputFileName = filePath.replace(/\.jsx$/, '.js');
  }

  const outputPath = join(outDir, outputFileName);

  // Ensure output directory exists
  await mkdir(dirname(outputPath), { recursive: true });

  // Compilable file types: use esbuild.build() with resolve plugin
  const compilable = new Set(['.ts', '.tsx', '.jsx', '.js', '.mjs', '.cjs']);
  if (compilable.has(ext)) {
    // Detect shebang before esbuild processes the file (esbuild strips shebangs)
    const raw = await readFile(fullPath, 'utf-8');
    const shebangMatch = raw.match(/^#!.*\n/);

    // Detect "use client" / "use server" directives (React Server Components)
    // These may appear after a shebang line
    const directiveMatch = raw.match(/^(?:#!.*\n)?(?<directive>['"]use (?:client|server)['"];?\s*\n)/);
    const directive = directiveMatch?.groups?.directive ?? null;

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
      plugins: [...extraPlugins, rewritePathsPlugin],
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

    compiledCode = await rewriteUrlReferences(compiledCode, filePath, packageDir, buildFiles);

    await writeFile(outputPath, compiledCode, 'utf-8');

    if (sourceMapContent) {
      await writeFile(outputPath + '.map', sourceMapContent, 'utf-8');
    }

    return;
  }

  // All other files: copy as-is
  const content = await readFile(fullPath);
  await writeFile(outputPath, content);
}
