#!/usr/bin/env node

import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { build } from "./index.ts";

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: "string" } },
  });
  if (positionals.length > 1) {
    throw new Error(
      `Expected one package folder, got ${positionals.length}: ${positionals.join(" ")}`,
    );
  }

  const packageDir = resolve(positionals[0] ?? ".");
  const summary = await build({
    packageDir,
    outDir: values.out ? resolve(values.out) : resolve(packageDir, "out"),
  });

  console.log(`\n✓ Build complete!`);
  console.log(`  Files compiled: ${summary.filesCompiled}`);
  console.log(`  Output directory: ${summary.outDir}`);
} catch (error) {
  console.error(
    "✗ Build failed:",
    error instanceof Error ? error.message : String(error),
  );
  process.exitCode = 1;
}
