#!/usr/bin/env node

import { bundle } from './index.ts';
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
