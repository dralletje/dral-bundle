import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { collect_registers } from "../src/index.ts";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("collect_registers", () => {
  it("should collect register() call with options object (specifier, { parentURL, data })", async () => {
    const calls = await collect_registers(
      path.resolve(__dirname, "./fixtures/register-with-options/register.ts")
    );

    console.log("[test] Recorded calls:", JSON.stringify(calls, null, 2));

    assert.ok(
      calls.length > 0,
      `Expected at least 1 register() call, got ${calls.length}.`
    );

    // initialize-loader-register.ts calls:
    //   register("./initialize-loader-hooks.ts", { parentURL: import.meta.url, data: { prefix: "[PREFIXED] " } })
    const firstCall = calls[0];
    assert.ok(firstCall, "Expected a recorded call");

    assert.equal(firstCall.specifier, "./initialize-loader-hooks.ts");
    assert.ok(
      typeof firstCall.parentURL === "string",
      `Expected parentURL to be a string, got ${typeof firstCall.parentURL}`
    );
    assert.ok(
      firstCall.parentURL.includes("register-with-options/register"),
      `Expected parentURL to reference the register file, got: ${firstCall.parentURL}`
    );
    assert.deepEqual(firstCall.data, { prefix: "[PREFIXED] " });
  });

  it("should collect register() call with string parentURL (specifier, parentURL)", async () => {
    const calls = await collect_registers(
      path.resolve(__dirname, "./fixtures/register-with-string/register.ts")
    );

    console.log("[test] Recorded calls:", JSON.stringify(calls, null, 2));

    assert.ok(
      calls.length > 0,
      `Expected at least 1 register() call, got ${calls.length}.`
    );

    // text-loader/register.ts calls:
    //   register("./text-loader-hooks.ts", import.meta.url)
    const firstCall = calls[0];
    assert.ok(firstCall, "Expected a recorded call");

    assert.equal(firstCall.specifier, "./text-loader-hooks.ts");
    assert.ok(
      typeof firstCall.parentURL === "string",
      `Expected parentURL to be a string, got ${typeof firstCall.parentURL}`
    );
    assert.ok(
      firstCall.parentURL.includes("register-with-string/register"),
      `Expected parentURL to reference the register file, got: ${firstCall.parentURL}`
    );
    // This call should NOT have a data property
    assert.equal(firstCall.data, undefined, "Expected no data property for simple register call");
  });
});
