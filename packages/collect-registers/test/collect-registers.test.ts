import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { collect_registers } from "../src/index.ts";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("collect_registers", () => {
  it("should collect register with options object (specifier, { parentURL, data })", async () => {
    const targetPath = path.resolve(
      __dirname,
      "fixtures/register-with-options/register.ts"
    );
    const calls = await collect_registers(targetPath);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.specifier, "./initialize-loader-hooks.ts");
    assert.ok(calls[0]?.parentURL.includes("register-with-options/register"));
    assert.deepEqual(calls[0]?.data, { prefix: "[PREFIXED] " });
  });

  it("should collect register with string parentURL (specifier, parentURL)", async () => {
    const targetPath = path.resolve(
      __dirname,
      "fixtures/register-with-string/register.ts"
    );
    const calls = await collect_registers(targetPath);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.specifier, "./text-loader-hooks.ts");
    assert.ok(calls[0]?.parentURL.includes("register-with-string/register"));
    assert.equal(calls[0]?.data, undefined);
  });

  it("should collect register called on the default export (module.register)", async () => {
    const targetPath = path.resolve(
      __dirname,
      "fixtures/register-default-import/register.ts"
    );
    const calls = await collect_registers(targetPath);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.specifier, "./hooks.ts");
    assert.ok(calls[0]?.parentURL.includes("register-default-import/register"));
  });

  it("should fail on registerHooks, which it cannot collect yet", async () => {
    const targetPath = path.resolve(
      __dirname,
      "fixtures/register-hooks/register.ts"
    );
    await assert.rejects(
      collect_registers(targetPath),
      /register-hooks\/register\.ts calls module\.registerHooks\(\), which collect-registers cannot collect yet/
    );
  });
});

describe("isolation", () => {
  it("should not affect parent thread's node:module", async () => {
    const targetPath = path.resolve(
      __dirname,
      "fixtures/register-with-options/register.ts"
    );
    await collect_registers(targetPath);

    const { register } = await import("node:module");
    assert.equal(typeof register, "function");
    assert.ok(
      register.toString().includes("native code") || register.toString().length > 50,
      "register should be the real implementation"
    );
  });

  it("should not leak state between sequential calls", async () => {
    const target1 = path.resolve(
      __dirname,
      "fixtures/register-with-options/register.ts"
    );
    const target2 = path.resolve(
      __dirname,
      "fixtures/register-with-string/register.ts"
    );

    const calls1 = await collect_registers(target1);
    const calls2 = await collect_registers(target2);

    assert.equal(calls1.length, 1);
    assert.equal(calls2.length, 1);
    assert.equal(calls1[0]?.specifier, "./initialize-loader-hooks.ts");
    assert.equal(calls2[0]?.specifier, "./text-loader-hooks.ts");
  });

  it("should handle concurrent calls without interference", async () => {
    const target1 = path.resolve(
      __dirname,
      "fixtures/register-with-options/register.ts"
    );
    const target2 = path.resolve(
      __dirname,
      "fixtures/register-with-string/register.ts"
    );

    const [calls1, calls2] = await Promise.all([
      collect_registers(target1),
      collect_registers(target2),
    ]);

    assert.equal(calls1.length, 1);
    assert.equal(calls2.length, 1);
    assert.equal(calls1[0]?.specifier, "./initialize-loader-hooks.ts");
    assert.equal(calls2[0]?.specifier, "./text-loader-hooks.ts");
  });
});
