import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { build } from '../src/index.ts';
import { validateOutput } from '../src/validate-output.ts';

const fixturesDir = resolve(import.meta.dirname, '../test-fixtures');

/**
 * Check if a file is likely binary based on its extension
 */
function isBinaryFile(filePath: string): boolean {
  const binaryExtensions = ['.png', '.jpg', '.jpeg', '.gif', '.bin', '.wasm'];
  return binaryExtensions.some(ext => filePath.toLowerCase().endsWith(ext));
}

/**
 * Recursively get all files in a directory
 */
async function getAllFiles(dir: string, baseDir: string = dir): Promise<string[]> {
  const files: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    const relativePath = relative(baseDir, fullPath);

    if (entry.isDirectory()) {
      const subFiles = await getAllFiles(fullPath, baseDir);
      files.push(...subFiles);
    } else {
      files.push(relativePath);
    }
  }

  return files.sort();
}

/**
 * Compare two files and return null if they match, or an error message if they differ
 */
async function compareFiles(
  outputPath: string,
  expectedPath: string,
  relativePath: string
): Promise<string | null> {
  try {
    const outputContent = await readFile(outputPath);
    const expectedContent = await readFile(expectedPath);

    // Compare byte-for-byte
    if (outputContent.length !== expectedContent.length) {
      if (isBinaryFile(relativePath)) {
        return `Binary content differs (size: ${outputContent.length} vs ${expectedContent.length})`;
      }
      return `Content length differs (${outputContent.length} vs ${expectedContent.length})`;
    }

    if (!outputContent.equals(expectedContent)) {
      if (isBinaryFile(relativePath)) {
        return 'Binary content differs';
      }

      // For text files, show the first difference
      const outputText = outputContent.toString('utf-8');
      const expectedText = expectedContent.toString('utf-8');
      const outputLines = outputText.split('\n');
      const expectedLines = expectedText.split('\n');

      for (let i = 0; i < Math.max(outputLines.length, expectedLines.length); i++) {
        if (outputLines[i] !== expectedLines[i]) {
          return (
            `First difference at line ${i + 1}:\n` +
            `  Expected: ${JSON.stringify(expectedLines[i] || '(missing)')}\n` +
            `  Got:      ${JSON.stringify(outputLines[i] || '(missing)')}`
          );
        }
      }

      return 'Content differs (unknown reason)';
    }

    return null;
  } catch (error) {
    return `Error reading file: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/**
 * Recursively compare output and expected directories
 */
async function compareDirectories(
  outputDir: string,
  expectedDir: string
): Promise<string | null> {
  const outputFiles = await getAllFiles(outputDir);
  const expectedFiles = await getAllFiles(expectedDir);

  // Check for missing or extra files
  const outputSet = new Set(outputFiles);
  const expectedSet = new Set(expectedFiles);

  for (const file of expectedSet) {
    if (!outputSet.has(file)) {
      return `File missing in output: ${file}`;
    }
  }

  for (const file of outputSet) {
    if (!expectedSet.has(file)) {
      return `Extra file in output: ${file}`;
    }
  }

  // Compare file contents
  for (const file of outputFiles) {
    const outputPath = join(outputDir, file);
    const expectedPath = join(expectedDir, file);
    const diff = await compareFiles(outputPath, expectedPath, file);

    if (diff) {
      return `File differs: ${file}\n  ${diff}`;
    }
  }

  return null;
}

/**
 * Discover all test fixtures
 */
async function discoverFixtures(): Promise<string[]> {
  const entries = await readdir(fixturesDir, { withFileTypes: true });
  const fixtures: string[] = [];

  for (const entry of entries) {
    if (entry.isDirectory()) {
      const inputDir = join(fixturesDir, entry.name, 'input');
      try {
        await readdir(inputDir);
        fixtures.push(entry.name);
      } catch {
        // Directory doesn't have an input folder, skip it
      }
    }
  }

  return fixtures.sort();
}

// Main test suite
describe('dral-compile compiler', async () => {
  const fixtures = await discoverFixtures();

  if (fixtures.length === 0) {
    test('no fixtures found', () => {
      assert.fail('No test fixtures found in test-fixtures/');
    });
    return;
  }

  for (const fixtureName of fixtures) {
    test(`fixture: ${fixtureName}`, async () => {
      const fixtureDir = join(fixturesDir, fixtureName);
      const inputDir = join(fixtureDir, 'input');
      const outputDir = join(fixtureDir, 'output');
      const expectedDir = join(fixtureDir, 'expected');

      // Clean output directory if it exists
      try {
        await rm(outputDir, { recursive: true, force: true });
      } catch {
        // Directory doesn't exist, that's fine
      }

      // Run the build
      const result = await build({
        packageDir: inputDir,
        outDir: outputDir,
      });

      assert.ok(result.filesCompiled >= 0, 'Build should return filesCompiled count');
      assert.strictEqual(result.outDir, outputDir, 'Build should return correct outDir');

      // Compare output with expected
      const diff = await compareDirectories(outputDir, expectedDir);
      assert.strictEqual(diff, null, `Snapshot mismatch for ${fixtureName}:\n${diff}`);

      // Validate that all imports resolve to actual files
      const validationErrors = await validateOutput(outputDir);
      assert.strictEqual(
        validationErrors.length,
        0,
        `Import validation failed for ${fixtureName}:\n${validationErrors.map(e => `  ${e.file}: import "${e.importPath}" not found (resolved to ${e.resolvedPath})`).join('\n')}`
      );
    });
  }
});
