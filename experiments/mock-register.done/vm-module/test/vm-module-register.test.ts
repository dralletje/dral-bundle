import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { collect_registers } from "../src/index.ts"

describe("collect_registers()", () => {
  it("should capture register() call with object second argument", async () => {
    const testDir = dirname(fileURLToPath(import.meta.url))
    const targetFile = resolve(
      testDir,
      "./fixtures/register-with-options/register.ts"
    )

    const calls = await collect_registers(targetFile)

    assert.strictEqual(calls.length, 1, "should have exactly one register call")
    assert.deepStrictEqual(calls[0], {
      specifier: "./initialize-loader-hooks.ts",
      parentURL: calls[0].parentURL, // dynamic file URL, just check it exists
      data: { prefix: "[PREFIXED] " },
    })
    assert.strictEqual(typeof calls[0].parentURL, "string")
    assert.ok(calls[0].parentURL.startsWith("file://"), "parentURL should be a file URL")
  })

  it("should capture register() call with string second argument", async () => {
    const testDir = dirname(fileURLToPath(import.meta.url))
    const targetFile = resolve(
      testDir,
      "./fixtures/register-with-string/register.ts"
    )

    const calls = await collect_registers(targetFile)

    assert.strictEqual(calls.length, 1, "should have exactly one register call")
    assert.deepStrictEqual(calls[0], {
      specifier: "./text-loader-hooks.ts",
      parentURL: calls[0].parentURL,
    })
    assert.strictEqual(typeof calls[0].parentURL, "string")
    assert.ok(calls[0].parentURL.startsWith("file://"), "parentURL should be a file URL")
    assert.strictEqual(calls[0].data, undefined, "data should be undefined for string form")
  })
})
