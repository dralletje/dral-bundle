import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../src/index.ts';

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
