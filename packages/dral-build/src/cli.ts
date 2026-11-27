#!/usr/bin/env node

import { build } from './index.ts';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

async function main() {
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
  
  try {
    const summary = await build(buildOptions);
    
    console.log(`\n✓ Build complete!`);
    console.log(`  Files compiled: ${summary.filesCompiled}`);
    console.log(`  Output directory: ${summary.outDir}`);
    process.exit(0);
  } catch (error) {
    console.error('✗ Build failed:', error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

main();
