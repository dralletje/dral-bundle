import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { collect_registers } from "../src/index.ts"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

describe("collect_registers", () => {
  it("should collect register() call from initialize-loader-register.ts", async () => {
    const calls = await collect_registers(
      path.resolve(__dirname, "./fixtures/register-with-options/register.ts")
    )

    assert.strictEqual(calls.length, 1, "should capture exactly one register call")

    const call = calls[0]
    assert.strictEqual(typeof call.specifier, "string")
    assert.match(call.specifier, /initialize-loader-hooks\.ts$/)
    assert.strictEqual(typeof call.parentURL, "string")
    assert.deepStrictEqual(call.data, { prefix: "[PREFIXED] " })
  })

  it("should collect register() call from text-loader register.ts without data", async () => {
    const calls = await collect_registers(
      path.resolve(__dirname, "./fixtures/register-with-string/register.ts")
    )

    assert.strictEqual(calls.length, 1, "should capture exactly one register call")

    const call = calls[0]
    assert.strictEqual(typeof call.specifier, "string")
    assert.match(call.specifier, /text-loader-hooks\.ts$/)
    assert.strictEqual(typeof call.parentURL, "string")
    assert.strictEqual(call.data, undefined, "data should be undefined when not provided")
  })
})
