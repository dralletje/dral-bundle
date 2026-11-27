import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { planWorkspace } from '../src/index.ts';

/** Write a workspace of package.json files into a temporary folder. */
async function workspace(files: Record<string, unknown>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'workspace-plan-test-'));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return root;
}

describe('planWorkspace', () => {
  it('is standalone without workspace: dependencies (no workspace needed)', async () => {
    const root = await workspace({
      'package.json': { name: 'solo', dependencies: { leftpad: '^1.0.0' } },
    });
    try {
      assert.deepEqual(await planWorkspace(root), { kind: 'standalone' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('vendors private packages transitively, depends on public ones, merges external ranges', async () => {
    const root = await workspace({
      'pnpm-workspace.yaml': 'packages:\n  - "packages/*"\n',
      'packages/app/package.json': {
        name: 'app',
        dependencies: { middle: 'workspace:*', published: 'workspace:^', leftpad: '^1.0.0' },
        devDependencies: { tooling: 'workspace:*' },
      },
      'packages/middle/package.json': {
        name: 'middle',
        private: true,
        dependencies: { core: 'workspace:*', leftpad: '^1.2.0' },
      },
      'packages/core/package.json': { name: 'core', private: true },
      'packages/published/package.json': { name: 'published', version: '2.3.0' },
      'packages/tooling/package.json': { name: 'tooling', private: true },
    });
    try {
      const plan = await planWorkspace(join(root, 'packages/app'));
      assert.equal(plan.kind, 'workspace');
      if (plan.kind !== 'workspace') return;
      assert.equal(plan.workspaceRoot, root);
      assert.deepEqual(plan.vendored.map((member) => member.packageJson.name), ['middle', 'core']);
      assert.deepEqual(plan.vendored.map((member) => member.dir), [join(root, 'packages/middle'), join(root, 'packages/core')]);
      assert.deepEqual(plan.dependencies, { leftpad: '^1.2.0', published: '^2.3.0' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('plans peer and optional dependencies of the package and its vendored packages', async () => {
    const root = await workspace({
      'pnpm-workspace.yaml': 'packages:\n  - "packages/*"\n',
      'packages/app/package.json': {
        name: 'app',
        dependencies: { lib: 'workspace:*', published: 'workspace:*' },
        peerDependencies: { react: '^19.0.0', shared: 'workspace:^' },
        optionalDependencies: { fsevents: '^2.3.0' },
      },
      'packages/lib/package.json': {
        name: 'lib',
        private: true,
        peerDependencies: { react: '^19.1.0', 'react-dom': '^19.0.0' },
        peerDependenciesMeta: { react: { optional: true }, 'react-dom': { optional: true } },
        optionalDependencies: { shared: 'workspace:*' },
      },
      // Public: its own peers are its business, not the bundle's
      'packages/published/package.json': { name: 'published', version: '1.0.0', peerDependencies: { vue: '^3.0.0' } },
      'packages/shared/package.json': { name: 'shared', version: '0.4.0' },
    });
    try {
      const plan = await planWorkspace(join(root, 'packages/app'));
      assert.equal(plan.kind, 'workspace');
      if (plan.kind !== 'workspace') return;
      assert.deepEqual(plan.peerDependencies, { react: '^19.1.0', 'react-dom': '^19.0.0', shared: '^0.4.0' });
      // react is required by app, so only react-dom stays optional
      assert.deepEqual(plan.peerDependenciesMeta, { 'react-dom': { optional: true } });
      assert.deepEqual(plan.optionalDependencies, { fsevents: '^2.3.0', shared: '^0.4.0' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('is not standalone with only a workspace: peer dependency', async () => {
    const root = await workspace({
      'pnpm-workspace.yaml': 'packages:\n  - "packages/*"\n',
      'packages/app/package.json': { name: 'app', peerDependencies: { shared: 'workspace:*' } },
      'packages/shared/package.json': { name: 'shared', version: '2.0.0' },
    });
    try {
      const plan = await planWorkspace(join(root, 'packages/app'));
      assert.equal(plan.kind, 'workspace');
      if (plan.kind !== 'workspace') return;
      assert.deepEqual(plan.peerDependencies, { shared: '^2.0.0' });
      assert.deepEqual(plan.vendored, []);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('fails on a private workspace package as a peer dependency', async () => {
    const root = await workspace({
      'pnpm-workspace.yaml': 'packages:\n  - "packages/*"\n',
      'packages/app/package.json': { name: 'app', peerDependencies: { secret: 'workspace:*' } },
      'packages/secret/package.json': { name: 'secret', private: true },
    });
    try {
      await assert.rejects(planWorkspace(join(root, 'packages/app')), /private workspace package "secret" in peerDependencies/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('fails on external ranges that do not overlap', async () => {
    const root = await workspace({
      'pnpm-workspace.yaml': 'packages:\n  - "packages/*"\n',
      'packages/app/package.json': { name: 'app', dependencies: { lib: 'workspace:*', leftpad: '^1.0.0' } },
      'packages/lib/package.json': { name: 'lib', private: true, dependencies: { leftpad: '^2.0.0' } },
    });
    try {
      await assert.rejects(planWorkspace(join(root, 'packages/app')), /Version conflicts detected[\s\S]*leftpad/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('fails on a public workspace dependency without a version', async () => {
    const root = await workspace({
      'pnpm-workspace.yaml': 'packages:\n  - "packages/*"\n',
      'packages/app/package.json': { name: 'app', dependencies: { lib: 'workspace:*' } },
      'packages/lib/package.json': { name: 'lib' },
    });
    try {
      await assert.rejects(planWorkspace(join(root, 'packages/app')), /"lib" has no version field/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
