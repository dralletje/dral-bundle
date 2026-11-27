import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { collect_registers } from "../src/index.ts"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

describe("collect_registers", () => {
  it("should collect register call with options object (parentURL + data)", async () => {
    const targetPath = path.resolve(
      __dirname,
      "./fixtures/register-with-options/register.ts"
    )

    const calls = await collect_registers(targetPath)

    assert.equal(calls.length, 1, "Should have exactly one register call")

    const call = calls[0]
    assert.equal(call.specifier, "./initialize-loader-hooks.ts")
    assert.ok(call.parentURL, "Should have parentURL")
    assert.ok(
      call.parentURL.endsWith("register-with-options/register.ts"),
      `parentURL should end with register-with-options/register.ts, got: ${call.parentURL}`
    )
    assert.deepEqual(call.data, { prefix: "[PREFIXED] " })
  })

  it("should collect register call with string parentURL", async () => {
    const targetPath = path.resolve(
      __dirname,
      "./fixtures/register-with-string/register.ts"
    )

    const calls = await collect_registers(targetPath)

    assert.equal(calls.length, 1, "Should have exactly one register call")

    const call = calls[0]
    assert.equal(call.specifier, "./text-loader-hooks.ts")
    assert.ok(call.parentURL, "Should have parentURL")
    assert.ok(
      call.parentURL.endsWith("register.ts"),
      `parentURL should end with register.ts, got: ${call.parentURL}`
    )
    assert.equal(call.data, undefined, "Should not have data")
  })
})
