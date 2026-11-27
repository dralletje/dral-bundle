import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { collect_registers } from "../src/index.ts";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("collect_registers (worker-hooks)", () => {
  it("should collect register() call with options object (specifier, { parentURL, data })", async () => {
    const targetPath = path.resolve(
      __dirname,
      "./fixtures/register-with-options/register.ts"
    );

    const calls = await collect_registers(targetPath);

    console.log("[test] Recorded calls:", JSON.stringify(calls, null, 2));

    assert.equal(calls.length, 1, "Should have exactly one register call");

    const call = calls[0];
    assert.equal(call.specifier, "./initialize-loader-hooks.ts");
    assert.ok(call.parentURL, "Should have parentURL");
    assert.ok(
      call.parentURL.includes("register-with-options/register"),
      `Expected parentURL to reference the register file, got: ${call.parentURL}`
    );
    assert.deepEqual(call.data, { prefix: "[PREFIXED] " });
  });

  it("should collect register() call with string parentURL (specifier, parentURL)", async () => {
    const targetPath = path.resolve(
      __dirname,
      "./fixtures/register-with-string/register.ts"
    );

    const calls = await collect_registers(targetPath);

    console.log("[test] Recorded calls:", JSON.stringify(calls, null, 2));

    assert.equal(calls.length, 1, "Should have exactly one register call");

    const call = calls[0];
    assert.equal(call.specifier, "./text-loader-hooks.ts");
    assert.ok(call.parentURL, "Should have parentURL");
    assert.ok(
      call.parentURL.includes("register-with-string/register"),
      `Expected parentURL to reference the register file, got: ${call.parentURL}`
    );
    assert.equal(call.data, undefined, "Should not have data");
  });

  // Conditional tests for shared fixtures
  const fixturesDir = path.resolve(__dirname, "../../test/fixtures");

  const relativeImportFixture = path.resolve(fixturesDir, "register-with-relative-import/register.ts");
  const dependencyFixture = path.resolve(fixturesDir, "register-in-dependency/register.ts");

  const hasRelativeImportFixture = fs.existsSync(relativeImportFixture);
  const hasDependencyFixture = fs.existsSync(dependencyFixture);

  if (hasRelativeImportFixture) {
    it("should collect register() call from module with relative imports", async () => {
      const calls = await collect_registers(relativeImportFixture);

      console.log("[test] Recorded calls (relative import):", JSON.stringify(calls, null, 2));

      assert.equal(calls.length, 1, "Should have exactly one register call");

      const call = calls[0];
      assert.equal(call.specifier, "./my-hooks.ts");
      assert.ok(call.parentURL, "Should have parentURL");
      assert.deepEqual(call.data, { key: "value-from-config" });
    });
  }

  if (hasDependencyFixture) {
    it("should collect register() call from a dependency module", async () => {
      const calls = await collect_registers(dependencyFixture);

      console.log("[test] Recorded calls (dependency):", JSON.stringify(calls, null, 2));

      assert.equal(calls.length, 1, "Should have exactly one register call");

      const call = calls[0];
      assert.equal(call.specifier, "./my-hooks.ts");
      assert.ok(call.parentURL, "Should have parentURL");
      assert.ok(
        call.parentURL.includes("do-register"),
        `Expected parentURL to reference do-register, got: ${call.parentURL}`
      );
      assert.deepEqual(call.data, { source: "dependency" });
    });
  }
});

describe("isolation", () => {
  it("should not affect parent thread's node:module", async () => {
    // Call collect_registers to run the worker with the spy
    const targetPath = path.resolve(
      __dirname,
      "./fixtures/register-with-options/register.ts"
    );
    await collect_registers(targetPath);

    // Now verify that the parent thread's node:module is unaffected
    const { register } = await import("node:module");

    assert.equal(typeof register, "function", "register should be a function");
    assert.ok(register.name === "register" || register.name === "", "register should be the real function");
    // Verify it's not our spy by checking it's not the simple spy function
    assert.ok(register.toString().includes("native code") || register.toString().length > 50, "register should be the real implementation");
  });

  it("should not leak globalThis between calls", async () => {
    const targetPath1 = path.resolve(
      __dirname,
      "./fixtures/register-with-options/register.ts"
    );
    const targetPath2 = path.resolve(
      __dirname,
      "./fixtures/register-with-string/register.ts"
    );

    // First call
    const calls1 = await collect_registers(targetPath1);
    assert.equal(calls1.length, 1, "First call should have exactly one register call");
    assert.equal(calls1[0].specifier, "./initialize-loader-hooks.ts");

    // Second call with different file
    const calls2 = await collect_registers(targetPath2);
    assert.equal(calls2.length, 1, "Second call should have exactly one register call");
    assert.equal(calls2[0].specifier, "./text-loader-hooks.ts");

    // Verify they don't accumulate
    assert.notEqual(calls1[0].specifier, calls2[0].specifier, "Each call should only contain its own register calls");
  });

  it("multiple concurrent calls should not interfere", async () => {
    const targetPath1 = path.resolve(
      __dirname,
      "./fixtures/register-with-options/register.ts"
    );
    const targetPath2 = path.resolve(
      __dirname,
      "./fixtures/register-with-string/register.ts"
    );

    // Call both concurrently
    const [calls1, calls2] = await Promise.all([
      collect_registers(targetPath1),
      collect_registers(targetPath2),
    ]);

    // Verify each got only its own register call
    assert.equal(calls1.length, 1, "First concurrent call should have exactly one register call");
    assert.equal(calls1[0].specifier, "./initialize-loader-hooks.ts");

    assert.equal(calls2.length, 1, "Second concurrent call should have exactly one register call");
    assert.equal(calls2[0].specifier, "./text-loader-hooks.ts");

    // Verify they don't interfere with each other
    assert.notEqual(calls1[0].specifier, calls2[0].specifier, "Concurrent calls should not interfere");
  });
});
