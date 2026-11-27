import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"

import { collect_registers as collect_registers_custom_loader } from "collect-registers-custom-loader"
import { collect_registers as collect_registers_vm_module } from "collect-registers-vm-module"
import { collect_registers as collect_registers_worker_thread } from "collect-registers-worker-thread"
import { collect_registers as collect_registers_worker_hooks } from "collect-registers-worker-hooks"
import { collect_registers as collect_registers_test_mock } from "collect-registers-test-mock"

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const implementations = [
  { name: "custom-loader", collect: collect_registers_custom_loader },
  { name: "vm-module", collect: collect_registers_vm_module },
  { name: "worker-thread", collect: collect_registers_worker_thread },
  { name: "worker-hooks", collect: collect_registers_worker_hooks },
  { name: "test-mock", collect: collect_registers_test_mock },
]

// Resolve target paths relative to this test file
const initializeLoaderRegister = resolve(
  __dirname,
  "../fixtures/register-with-options/register.ts"
)
const textLoaderRegister = resolve(
  __dirname,
  "../fixtures/register-with-string/register.ts"
)
const registerWithRelativeImport = resolve(
  __dirname,
  "../fixtures/register-with-relative-import/register.ts"
)
const registerInDependency = resolve(
  __dirname,
  "../fixtures/register-in-dependency/register.ts"
)

for (const { name, collect } of implementations) {
  describe(`collect_registers [${name}]`, () => {
    it("should collect register with options object", async () => {
      const calls = await collect(initializeLoaderRegister)
      assert.equal(calls.length, 1)
      assert.equal(calls[0].specifier, "./initialize-loader-hooks.ts")
      assert.ok(calls[0].parentURL.includes("register-with-options/register"))
      assert.deepEqual(calls[0].data, { prefix: "[PREFIXED] " })
    })

    it("should collect register with string parentURL", async () => {
      const calls = await collect(textLoaderRegister)
      assert.equal(calls.length, 1)
      assert.equal(calls[0].specifier, "./text-loader-hooks.ts")
      assert.ok(calls[0].parentURL.includes("register.ts"))
      assert.equal(calls[0].data, undefined)
    })

    it("should collect register with relative import", async () => {
      const calls = await collect(registerWithRelativeImport)
      assert.equal(calls.length, 1)
      assert.equal(calls[0].specifier, "./my-hooks.ts")
      assert.ok(calls[0].parentURL.includes("register-with-relative-import/register.ts"))
      assert.deepEqual(calls[0].data, { key: "value-from-config" })
    })

    it("should collect register called from a transitive dependency", async () => {
      const calls = await collect(registerInDependency)
      assert.equal(calls.length, 1)
      assert.equal(calls[0].specifier, "./my-hooks.ts")
      assert.ok(calls[0].parentURL.includes("do-register.ts"))
      assert.deepEqual(calls[0].data, { source: "dependency" })
    })
  })
}
