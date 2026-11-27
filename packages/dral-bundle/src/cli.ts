#!/usr/bin/env node

import { bundle } from './index.ts';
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
  
  try {
    const summary = await bundle({
      packageDir: absolutePackageDir,
      outDir: absoluteOutDir,
    });
    
    console.log(`\n✓ Bundle complete!`);
    console.log(`  Files compiled: ${summary.filesCompiled}`);
    console.log(`  Vendored packages: ${summary.vendoredPackages.length > 0 ? summary.vendoredPackages.join(', ') : '(none)'}`);
    console.log(`  Output directory: ${summary.outDir}`);
    process.exit(0);
  } catch (error) {
    console.error('✗ Bundle failed:', error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

main();
