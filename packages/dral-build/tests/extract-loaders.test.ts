import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractLoaders, loaderFlagsIn } from '../src/extract-loaders.ts';
import { build } from '../src/index.ts';

describe('extractLoaders', () => {
  it('extracts --import with space-separated value', () => {
    const input = 'node --import ./loaders/register.ts app.ts';
    const result = extractLoaders(input);
    assert.deepStrictEqual(result, ['./loaders/register.ts']);
  });

  it('extracts --import with equals-separated value', () => {
    const input = 'node --import=./loaders/register.ts app.ts';
    const result = extractLoaders(input);
    assert.deepStrictEqual(result, ['./loaders/register.ts']);
  });

  it('extracts multiple --import flags', () => {
    const input = 'node --import ./loader1.ts --import ./loader2.ts app.ts';
    const result = extractLoaders(input);
    assert.deepStrictEqual(result, ['./loader1.ts', './loader2.ts']);
  });

  it('extracts mixed --import styles', () => {
    const input = 'node --import ./loader1.ts --import=./loader2.ts app.ts';
    const result = extractLoaders(input);
    assert.deepStrictEqual(result, ['./loader1.ts', './loader2.ts']);
  });

  it('returns empty array for command without --import', () => {
    const input = 'node app.ts';
    const result = extractLoaders(input);
    assert.deepStrictEqual(result, []);
  });

  it('returns empty array for empty string', () => {
    const input = '';
    const result = extractLoaders(input);
    assert.deepStrictEqual(result, []);
  });

  it('ignores --import at end of command with no value', () => {
    const input = 'node --import';
    const result = extractLoaders(input);
    assert.deepStrictEqual(result, []);
  });

  it('deduplicates identical loader paths', () => {
    const input = 'node --import ./loader.ts --import ./loader.ts app.ts';
    const result = extractLoaders(input);
    assert.deepStrictEqual(result, ['./loader.ts']);
  });

  it('handles realistic npm script with other flags', () => {
    const input = "node --import ./loaders/css-register.ts --experimental-vm-modules --test 'tests/**/*.test.ts'";
    const result = extractLoaders(input);
    assert.deepStrictEqual(result, ['./loaders/css-register.ts']);
  });

  it('handles tsx or ts-node style commands', () => {
    const input = 'tsx --import ./register.ts src/index.ts';
    const result = extractLoaders(input);
    assert.deepStrictEqual(result, ['./register.ts']);
  });
});

describe('loaderFlagsIn', () => {
  it('finds --import, --require, -r, --loader and --experimental-loader, with their values', () => {
    assert.deepEqual(
      loaderFlagsIn('--import ./a.mjs --require=./b.cjs -r c --loader d --experimental-loader=e'),
      ['--import ./a.mjs', '--require=./b.cjs', '-r c', '--loader d', '--experimental-loader=e'],
    );
  });

  it('ignores other flags', () => {
    assert.deepEqual(loaderFlagsIn('--no-warnings --max-old-space-size=4096 --test-reporter=tap'), []);
  });

  it('finds nothing in an empty NODE_OPTIONS', () => {
    assert.deepEqual(loaderFlagsIn(''), []);
  });
});

describe('build with loaders in NODE_OPTIONS', () => {
  it('fails, naming the flags', async () => {
    const before = process.env.NODE_OPTIONS;
    process.env.NODE_OPTIONS = '--no-warnings --import tsx';
    try {
      await assert.rejects(
        build({ packageDir: '/nonexistent', outDir: '/nonexistent/out' }),
        /NODE_OPTIONS has --import tsx\. dral-build does not take loaders from NODE_OPTIONS/,
      );
    } finally {
      if (before === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = before;
    }
  });
});
