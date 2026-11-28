import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { planWorkspace } from "../src/index.ts";

/** Write a workspace of package.json files into a temporary folder. */
async function workspace(files: Record<string, unknown>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "workspace-plan-test-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(
      join(root, path),
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return root;
}

describe("planWorkspace", () => {
  it("is standalone without workspace: dependencies (no workspace needed)", async () => {
    const root = await workspace({
      "package.json": { name: "solo", dependencies: { leftpad: "^1.0.0" } },
    });
    try {
      assert.deepEqual(await planWorkspace(root), { kind: "standalone" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("vendors private packages transitively, depends on public ones, merges external ranges", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: {
          middle: "workspace:*",
          published: "workspace:^",
          leftpad: "^1.0.0",
        },
        devDependencies: { tooling: "workspace:*" },
      },
      "packages/middle/package.json": {
        name: "middle",
        private: true,
        dependencies: { core: "workspace:*", leftpad: "^1.2.0" },
      },
      "packages/core/package.json": { name: "core", private: true },
      "packages/published/package.json": {
        name: "published",
        version: "2.3.0",
      },
      "packages/tooling/package.json": { name: "tooling", private: true },
    });
    try {
      const plan = await planWorkspace(join(root, "packages/app"));
      assert.equal(plan.kind, "workspace");
      if (plan.kind !== "workspace") return;
      assert.equal(plan.workspaceRoot, root);
      assert.deepEqual(
        plan.vendored.map((member) => member.packageJson.name),
        ["middle", "core"],
      );
      assert.deepEqual(
        plan.vendored.map((member) => member.dir),
        [join(root, "packages/middle"), join(root, "packages/core")],
      );
      assert.deepEqual(
        plan.dependencies,
        new Map([
          ["leftpad", "^1.2.0"],
          ["published", "^2.3.0"],
        ]),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("plans peer and optional dependencies of the package and its vendored packages", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { lib: "workspace:*", published: "workspace:*" },
        peerDependencies: { react: "^19.0.0", shared: "workspace:^" },
        optionalDependencies: { fsevents: "^2.3.0" },
      },
      "packages/lib/package.json": {
        name: "lib",
        private: true,
        peerDependencies: { react: "^19.1.0", "react-dom": "^19.0.0" },
        peerDependenciesMeta: {
          react: { optional: true },
          "react-dom": { optional: true },
        },
        optionalDependencies: { shared: "workspace:*" },
      },
      // Public: its own peers are its business, not the bundle's
      "packages/published/package.json": {
        name: "published",
        version: "1.0.0",
        peerDependencies: { vue: "^3.0.0" },
      },
      "packages/shared/package.json": { name: "shared", version: "0.4.0" },
    });
    try {
      const plan = await planWorkspace(join(root, "packages/app"));
      assert.equal(plan.kind, "workspace");
      if (plan.kind !== "workspace") return;
      assert.deepEqual(
        plan.peerDependencies,
        new Map([
          ["react", "^19.1.0"],
          ["react-dom", "^19.0.0"],
          ["shared", "^0.4.0"],
        ]),
      );
      // react is required by app, so only react-dom stays optional
      assert.deepEqual(
        plan.peerDependenciesMeta,
        new Map([["react-dom", { optional: true }]]),
      );
      // workspace:* is the exact version, as pnpm publishes it
      assert.deepEqual(
        plan.optionalDependencies,
        new Map([
          ["fsevents", "^2.3.0"],
          ["shared", "0.4.0"],
        ]),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("is not standalone with only a workspace: peer dependency", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        peerDependencies: { shared: "workspace:*" },
      },
      "packages/shared/package.json": { name: "shared", version: "2.0.0" },
    });
    try {
      const plan = await planWorkspace(join(root, "packages/app"));
      assert.equal(plan.kind, "workspace");
      if (plan.kind !== "workspace") return;
      assert.deepEqual(plan.peerDependencies, new Map([["shared", "2.0.0"]]));
      assert.deepEqual(plan.vendored, []);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails on a private workspace package as a peer dependency", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        peerDependencies: { secret: "workspace:*" },
      },
      "packages/secret/package.json": { name: "secret", private: true },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        /private workspace package "secret" in peerDependencies/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails on external ranges that do not overlap", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { lib: "workspace:*", leftpad: "^1.0.0" },
      },
      "packages/lib/package.json": {
        name: "lib",
        private: true,
        dependencies: { leftpad: "^2.0.0" },
      },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        /Version conflicts detected[\s\S]*leftpad/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("plans a dependency named like an Object.prototype property", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { lib: "workspace:*", constructor: "^1.0.0" },
      },
      "packages/lib/package.json": {
        name: "lib",
        private: true,
        dependencies: { constructor: "^1.2.0" },
      },
    });
    try {
      const plan = await planWorkspace(join(root, "packages/app"));
      assert.equal(plan.kind, "workspace");
      if (plan.kind !== "workspace") return;
      assert.deepEqual(plan.dependencies, new Map([["constructor", "^1.2.0"]]));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("gives each vendored member its name", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { "@scope/lib": "workspace:*" },
      },
      "packages/lib/package.json": { name: "@scope/lib", private: true },
    });
    try {
      const plan = await planWorkspace(join(root, "packages/app"));
      assert.equal(plan.kind, "workspace");
      if (plan.kind !== "workspace") return;
      assert.deepEqual(
        plan.vendored.map((member) => member.name),
        ["@scope/lib"],
      );
      assert.deepEqual(
        plan.vendored.map((member) => member.packageJson.name),
        ["@scope/lib"],
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails on a member whose package.json has a field of the wrong type, naming the file and field", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { fine: "workspace:*" },
      },
      "packages/broken/package.json": {
        name: "broken",
        private: true,
        dependencies: { leftpad: 1 },
      },
      "packages/fine/package.json": { name: "fine", private: true },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        (error) => {
          assert.ok(error instanceof Error);
          assert.ok(
            error.message.startsWith(
              `${join(root, "packages/broken/package.json")}: "dependencies.leftpad"`,
            ),
            error.message,
          );
          return true;
        },
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails on a member whose package.json is not JSON", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { fine: "workspace:*" },
      },
      "packages/garbled/package.json": '{ "name": "garbled",',
      "packages/fine/package.json": { name: "fine", private: true },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        /packages\/garbled\/package\.json: /,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("skips a matched folder without a package.json", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { lib: "workspace:*" },
      },
      "packages/lib/package.json": { name: "lib", private: true },
      "packages/notes/README.md": "# not a package",
      "packages/README.md": "# a file, not a folder",
    });
    try {
      const plan = await planWorkspace(join(root, "packages/app"));
      assert.equal(plan.kind, "workspace");
      if (plan.kind !== "workspace") return;
      assert.deepEqual(
        plan.vendored.map((member) => member.name),
        ["lib"],
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails on two members with the same name", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { lib: "workspace:*" },
      },
      "packages/lib/package.json": { name: "lib", private: true },
      "packages/lib-copy/package.json": { name: "lib", private: true },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        /Two workspace members are named "lib"/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails on ranges that overlap only in part: neither can be published for both", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { lib: "workspace:*", leftpad: "^1.2.0" },
      },
      "packages/lib/package.json": {
        name: "lib",
        private: true,
        dependencies: { leftpad: ">=1.0.0 <1.5.0" },
      },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        /Version conflicts detected in dependencies:\n\n  leftpad:\n    - app: \^1\.2\.0\n    - lib: >=1\.0\.0 <1\.5\.0/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("merges ranges that are not semver only when they are the same text", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: {
          lib: "workspace:*",
          tag: "latest",
          fork: "github:me/fork",
        },
      },
      "packages/lib/package.json": {
        name: "lib",
        private: true,
        dependencies: { tag: "latest", fork: "github:me/fork" },
      },
    });
    try {
      const plan = await planWorkspace(join(root, "packages/app"));
      assert.equal(plan.kind, "workspace");
      if (plan.kind !== "workspace") return;
      assert.deepEqual(
        plan.dependencies,
        new Map([
          ["fork", "github:me/fork"],
          ["tag", "latest"],
        ]),
      );

      await writeFile(
        join(root, "packages/lib/package.json"),
        JSON.stringify({
          name: "lib",
          private: true,
          dependencies: { tag: "next" },
        }),
      );
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        /Version conflicts detected[\s\S]*tag:\n    - app: latest\n    - lib: next/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not follow what a public workspace package depends on: it is installed from the registry", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { published: "workspace:^" },
      },
      "packages/published/package.json": {
        name: "published",
        version: "1.0.0",
        dependencies: { secret: "workspace:*", leftpad: "^9.0.0" },
      },
      "packages/secret/package.json": { name: "secret", private: true },
    });
    try {
      const plan = await planWorkspace(join(root, "packages/app"));
      assert.equal(plan.kind, "workspace");
      if (plan.kind !== "workspace") return;
      assert.deepEqual(plan.vendored, []);
      assert.deepEqual(plan.dependencies, new Map([["published", "^1.0.0"]]));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("publishes workspace: ranges as pnpm does", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: {
          exact: "workspace:*",
          caret: "workspace:^",
          tilde: "workspace:~",
          range: "workspace:>=1.0.0",
        },
      },
      "packages/exact/package.json": { name: "exact", version: "1.0.0" },
      "packages/caret/package.json": { name: "caret", version: "2.0.0" },
      "packages/tilde/package.json": { name: "tilde", version: "3.0.0" },
      "packages/range/package.json": { name: "range", version: "4.0.0" },
    });
    try {
      const plan = await planWorkspace(join(root, "packages/app"));
      assert.equal(plan.kind, "workspace");
      if (plan.kind !== "workspace") return;
      assert.deepEqual(
        plan.dependencies,
        new Map([
          ["caret", "^2.0.0"],
          ["exact", "1.0.0"],
          ["range", ">=1.0.0"],
          ["tilde", "~3.0.0"],
        ]),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails on a workspace: dependency that is not a range", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { lib: "workspace:../lib" },
      },
      "packages/lib/package.json": { name: "lib", version: "1.0.0" },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        /"workspace:\.\.\/lib" is not supported/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("resolves catalog: dependencies from pnpm-workspace.yaml, also without workspace: ones", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml":
        'packages:\n  - "packages/*"\ncatalog:\n  leftpad: ^1.0.0\ncatalogs:\n  react19:\n    react: ^19.0.0\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { leftpad: "catalog:" },
        peerDependencies: { react: "catalog:react19" },
      },
    });
    try {
      const plan = await planWorkspace(join(root, "packages/app"));
      assert.equal(plan.kind, "workspace");
      if (plan.kind !== "workspace") return;
      assert.deepEqual(plan.dependencies, new Map([["leftpad", "^1.0.0"]]));
      assert.deepEqual(plan.peerDependencies, new Map([["react", "^19.0.0"]]));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails on a catalog: dependency the catalog does not have", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml":
        'packages:\n  - "packages/*"\ncatalog:\n  leftpad: ^1.0.0\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { rightpad: "catalog:" },
      },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        /catalog "default" has no "rightpad"/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails when the package's own package.json has a field of the wrong type, naming the field", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      // Today a string "dependencies" is read as its characters: standalone
      "packages/app/package.json": { name: "app", dependencies: "workspace:*" },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        (error) => {
          assert.ok(error instanceof Error);
          assert.ok(
            error.message.startsWith(
              `${join(root, "packages/app/package.json")}: "dependencies"`,
            ),
            error.message,
          );
          return true;
        },
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails on a pnpm-workspace.yaml whose packages are not a list of strings, with the same message as today", async () => {
    for (const yaml of [
      'packages: "packages/*"\n',
      "packages:\n  - 1\n",
      "other: true\n",
    ]) {
      const root = await workspace({
        "pnpm-workspace.yaml": yaml,
        "packages/app/package.json": {
          name: "app",
          dependencies: { lib: "workspace:*" },
        },
      });
      try {
        await assert.rejects(
          planWorkspace(join(root, "packages/app")),
          /^Error: Invalid pnpm-workspace\.yaml format at .*pnpm-workspace\.yaml\. Expected 'packages' field with array of glob patterns\.$/,
          yaml,
        );
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  });

  it("fails on a public workspace dependency without a version", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/*"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { lib: "workspace:*" },
      },
      "packages/lib/package.json": { name: "lib" },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        /"lib" has no version field/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('leaves out a package excluded with a "!" pattern, and what is under it', async () => {
    const root = await workspace({
      "pnpm-workspace.yaml":
        'packages:\n  - "packages/**"\n  - "!packages/excluded"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { lib: "workspace:*", excluded: "workspace:*" },
      },
      "packages/lib/package.json": { name: "lib", private: true },
      "packages/excluded/package.json": { name: "excluded", private: true },
      "packages/excluded/nested/package.json": {
        name: "nested",
        private: true,
      },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        (error) => {
          assert.ok(error instanceof Error);
          assert.match(
            error.message,
            /Workspace dependency "excluded" referenced in package\.json but not found in workspace members/,
          );
          assert.match(
            error.message,
            /Available members: (app, lib|lib, app)$/,
          );
          return true;
        },
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('leaves out packages matched by a "!" glob pattern', async () => {
    const root = await workspace({
      "pnpm-workspace.yaml":
        'packages:\n  - "packages/**"\n  - "!**/test/**"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { lib: "workspace:*" },
      },
      "packages/lib/package.json": { name: "lib", private: true },
      "packages/test/package.json": { name: "top-fixture", private: true },
      "packages/lib/test/fixture/package.json": {
        name: "deep-fixture",
        private: true,
      },
    });
    try {
      const plan = await planWorkspace(join(root, "packages/app"));
      assert.equal(plan.kind, "workspace");
      if (plan.kind !== "workspace") return;
      assert.deepEqual(
        plan.vendored.map((member) => member.name),
        ["lib"],
      );

      const withFixture = join(root, "packages/other");
      await mkdir(withFixture);
      await writeFile(
        join(withFixture, "package.json"),
        JSON.stringify({
          name: "other",
          dependencies: { "deep-fixture": "workspace:*" },
        }),
      );
      await assert.rejects(
        planWorkspace(withFixture),
        /Workspace dependency "deep-fixture" referenced in package\.json but not found/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("never takes a package under node_modules as a member", async () => {
    const root = await workspace({
      "pnpm-workspace.yaml": 'packages:\n  - "packages/**"\n',
      "packages/app/package.json": {
        name: "app",
        dependencies: { installed: "workspace:*" },
      },
      "packages/app/node_modules/installed/package.json": {
        name: "installed",
        private: true,
      },
    });
    try {
      await assert.rejects(
        planWorkspace(join(root, "packages/app")),
        /Workspace dependency "installed" referenced in package\.json but not found in workspace members\. Available members: app$/,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
