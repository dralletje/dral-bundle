import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractLoaders } from '../src/extract-loaders.ts';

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
