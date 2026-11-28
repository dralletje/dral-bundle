import { readFile, writeFile, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { outputNameFor } from './output-names.ts';

/**
 * Handle bin files: ensure shebang and set executable permissions
 */
export async function handleBinFiles(packageJson: any, outDir: string): Promise<void> {
  const binField = packageJson.bin;
  if (!binField) return;
  
  const binPaths: string[] = [];
  
  if (typeof binField === 'string') {
    binPaths.push(binField);
  } else if (typeof binField === 'object' && binField !== null) {
    binPaths.push(...Object.values(binField).map(String));
  }
  
  for (const binPath of binPaths) {
    // The bin path in the original package.json may have .ts/.tsx extension,
    // but the compiled file in outDir will have .js extension
    const compiledBinPath = outputNameFor(binPath);
    const fullPath = join(outDir, compiledBinPath);
    
    try {
      let content = await readFile(fullPath, 'utf-8');
      
      // Ensure shebang is present; preserve existing one as-is
      const lines = content.split('\n');
      if (!lines[0] || !lines[0].startsWith('#!')) {
        // Add shebang only if there isn't one already
        lines.unshift('#!/usr/bin/env node');
        content = lines.join('\n');
      }
      await writeFile(fullPath, content, 'utf-8');
      
      // Set executable permissions (755)
      await chmod(fullPath, 0o755);
    } catch (error) {
      // Silently skip if file doesn't exist or can't be processed
      // (it might not have been compiled if it was a non-compilable format)
    }
  }
}
