#!/usr/bin/env node

import { build } from './index.ts';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string' } },
});

const packageDir = positionals.at(-1) ?? '.';
const outDir = values.out;

// Resolve to absolute paths
const absolutePackageDir = resolve(packageDir);
const absoluteOutDir = outDir ? resolve(outDir) : resolve(absolutePackageDir, 'out');

const buildOptions = {
  packageDir: absolutePackageDir,
  outDir: absoluteOutDir,
};

// No process.exit: the build leaves nothing running (the loaders' workers
// are closed once the compile is done), so Node exits when output is flushed
try {
  const summary = await build(buildOptions);

  console.log(`\n✓ Build complete!`);
  console.log(`  Files compiled: ${summary.filesCompiled}`);
  console.log(`  Output directory: ${summary.outDir}`);
} catch (error) {
  console.error('✗ Build failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
