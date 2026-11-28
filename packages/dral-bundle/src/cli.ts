#!/usr/bin/env node

import { bundle } from './index.ts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parsePackageJson } from 'package-json';

const help = `Usage: dral-bundle [dir] [--out <dir>]

Bundle the package in <dir> (default: .) from its pnpm workspace into one
publishable folder: compiled, with its private workspace packages in vendor/.

Options:
  --out <dir>   output folder (default: <dir>/out)
  --help        show this help
  --version     show the version`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      help: { type: 'boolean' },
      version: { type: 'boolean' },
    },
  });

  if (values.help) {
    console.log(help);
  } else if (values.version) {
    // ../package.json from src/cli.ts, in the repo and in the published package alike
    const packageJsonUrl = new URL('../package.json', import.meta.url);
    const packageJson = parsePackageJson(readFileSync(packageJsonUrl, 'utf-8'), fileURLToPath(packageJsonUrl));
    console.log(packageJson.version);
  } else {
    if (positionals.length > 1) {
      throw new Error(`Expected one package folder, got ${positionals.length}: ${positionals.join(' ')}`);
    }

    const absolutePackageDir = resolve(positionals[0] ?? '.');
    const absoluteOutDir = values.out ? resolve(values.out) : resolve(absolutePackageDir, 'out');

    // dral-build's hooks workers are unref'd while idle, so nothing keeps
    // the process alive once the bundle is done: no process.exit() needed
    const summary = await bundle({
      packageDir: absolutePackageDir,
      outDir: absoluteOutDir,
    });

    console.log(`\n✓ Bundle complete!`);
    console.log(`  Files compiled: ${summary.filesCompiled}`);
    console.log(`  Vendored packages: ${summary.vendoredPackages.length > 0 ? summary.vendoredPackages.join(', ') : '(none)'}`);
    console.log(`  Output directory: ${summary.outDir}`);
  }
} catch (error) {
  console.error('✗ Bundle failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
