#!/usr/bin/env node

import { build } from './index.ts';
import { resolve } from 'node:path';

async function main() {
  const args = process.argv.slice(2);
  
  let packageDir = '.';
  let outDir: string | undefined;
  
  // Parse arguments
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out' && i + 1 < args.length) {
      outDir = args[i + 1];
      i++;
    } else if (!args[i].startsWith('--')) {
      packageDir = args[i];
    }
  }
  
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
