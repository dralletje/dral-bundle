import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { bundle } from '../src/index.ts';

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
 * Discover all test fixtures that have both input/ and expected/ directories
 */
async function discoverFixtures(): Promise<string[]> {
  const entries = await readdir(fixturesDir, { withFileTypes: true });
  const fixtures: string[] = [];

  for (const entry of entries) {
    if (entry.isDirectory()) {
      const inputDir = join(fixturesDir, entry.name, 'input');
      const expectedDir = join(fixturesDir, entry.name, 'expected');
      try {
        await readdir(inputDir);
        await readdir(expectedDir);
        fixtures.push(entry.name);
      } catch {
        // Directory doesn't have both input and expected folders, skip it
      }
    }
  }

  return fixtures.sort();
}

describe('dral-bundle', async () => {
  // === Snapshot tests ===
  // Discover fixtures that have both input/ and expected/ directories
  const fixtures = await discoverFixtures();

  if (fixtures.length === 0) {
    test('no fixtures found', () => {
      assert.fail('No test fixtures found in test-fixtures/');
    });
  } else {
    for (const fixtureName of fixtures) {
      test(`fixture: ${fixtureName}`, async () => {
        const fixtureDir = join(fixturesDir, fixtureName);
        const inputDir = join(fixtureDir, 'input');
        const outputDir = join(fixtureDir, 'output');
        const expectedDir = join(fixtureDir, 'expected');

        // Clean output directory
        await rm(outputDir, { recursive: true, force: true });

        // Determine the package directory to bundle
        // For workspace fixtures, the target package is specified by a "target" file
        // For simple fixtures (no pnpm-workspace.yaml), the input IS the package
        let packageDir: string;
        try {
          const targetFile = await readFile(join(inputDir, 'target'), 'utf-8');
          packageDir = join(inputDir, targetFile.trim());
        } catch {
          // No target file — input directory IS the package
          packageDir = inputDir;
        }

        const result = await bundle({ packageDir, outDir: outputDir });

        assert.ok(result.filesCompiled >= 0, 'Should return filesCompiled count');
        assert.strictEqual(result.outDir, outputDir, 'Should return correct outDir');

        // Compare output with expected
        const diff = await compareDirectories(outputDir, expectedDir);
        assert.strictEqual(diff, null, `Snapshot mismatch for ${fixtureName}:\n${diff}`);
      });
    }
  }

  // === Error tests ===
  describe('error conditions', () => {
    test('missing-workspace-member: throws when workspace dep not found', async () => {
      const fixtureDir = join(fixturesDir, 'missing-workspace-member');
      const inputDir = join(fixtureDir, 'input');
      const outputDir = join(fixtureDir, 'output');

      await rm(outputDir, { recursive: true, force: true });

      let targetFile: string;
      try {
        targetFile = await readFile(join(inputDir, 'target'), 'utf-8');
      } catch {
        throw new Error('missing-workspace-member fixture must have a target file');
      }
      const packageDir = join(inputDir, targetFile.trim());

      await assert.rejects(
        () => bundle({ packageDir, outDir: outputDir }),
        (error: Error) => {
          assert.ok(
            error.message.includes('nonexistent-pkg'),
            `Error should mention "nonexistent-pkg", got: ${error.message}`
          );
          assert.ok(
            error.message.includes('not found in workspace members'),
            `Error should mention "not found in workspace members", got: ${error.message}`
          );
          return true;
        }
      );
    });

    test('package-not-in-workspace: throws when target package is not in workspace', async () => {
      const fixtureDir = join(fixturesDir, 'package-not-in-workspace');
      const inputDir = join(fixtureDir, 'input');
      const outputDir = join(fixtureDir, 'output');

      await rm(outputDir, { recursive: true, force: true });

      const targetFile = await readFile(join(inputDir, 'target'), 'utf-8');
      const packageDir = join(inputDir, targetFile.trim());

      await assert.rejects(
        () => bundle({ packageDir, outDir: outputDir }),
        (error: Error) => {
          assert.ok(
            error.message.includes('not listed as a member'),
            `Error should mention "not listed as a member", got: ${error.message}`
          );
          return true;
        }
      );
    });

    test('version-conflict: throws when external deps have incompatible versions', async () => {
      const fixtureDir = join(fixturesDir, 'version-conflict');
      const inputDir = join(fixtureDir, 'input');
      const outputDir = join(fixtureDir, 'output');

      await rm(outputDir, { recursive: true, force: true });

      const targetFile = await readFile(join(inputDir, 'target'), 'utf-8');
      const packageDir = join(inputDir, targetFile.trim());

      await assert.rejects(
        () => bundle({ packageDir, outDir: outputDir }),
        (error: Error) => {
          assert.ok(
            error.message.includes('Version conflicts detected'),
            `Error should mention "Version conflicts detected", got: ${error.message}`
          );
          assert.ok(
            error.message.includes('leftpad'),
            `Error should mention "leftpad", got: ${error.message}`
          );
          return true;
        }
      );
    });
  });
});
