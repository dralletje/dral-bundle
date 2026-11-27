import { describe, it } from "node:test"
import assert from "node:assert/strict"
import * as esbuild from "esbuild"
import path from "node:path"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { nodeRegisterToEsbuild } from "../src/index.ts"

let exec = promisify(execFile)
let rootDir = new URL("..", import.meta.url).pathname

/**
 * Helper: build an app with nodeRegisterToEsbuild, then run the bundle and
 * capture stdout. Returns both the bundle source and the runtime output.
 */
async function buildAndRunWithRegisterFile(
  registerPath: string,
  appPath: string,
): Promise<{ bundleSource: string; runtimeOutput: string }> {
  let plugins = await nodeRegisterToEsbuild(path.resolve(rootDir, registerPath))

  let result = await esbuild.build({
    entryPoints: [path.resolve(rootDir, appPath)],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    plugins,
    logLevel: "silent",
  })

  if (result.errors.length > 0) {
    throw new Error(
      `esbuild errors:\n${result.errors.map((e) => e.text).join("\n")}`,
    )
  }

  let bundleSource = result.outputFiles[0]!.text

  // Write to a temp file and run it
  let tmpDir = path.resolve(rootDir, "test/.tmp-register")
  let { mkdirSync, writeFileSync, rmSync } = await import("node:fs")
  mkdirSync(tmpDir, { recursive: true })
  let tmpFile = path.resolve(tmpDir, "bundle.mjs")
  writeFileSync(tmpFile, bundleSource)

  try {
    let { stdout } = await exec("node", [tmpFile])
    return { bundleSource, runtimeOutput: stdout.trim() }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

// ─── nodeRegisterToEsbuild - basic functionality ──────────────────────────

describe("nodeRegisterToEsbuild - basic functionality", () => {
  it("returns an array of plugins", async () => {
    let plugins = await nodeRegisterToEsbuild(
      path.resolve(rootDir, "examples/text-loader/register.ts"),
    )

    assert.ok(Array.isArray(plugins))
    assert.equal(plugins.length, 1)

    let [plugin] = plugins
    assert.ok(plugin)
    assert.ok(typeof plugin.name === "string")
    assert.ok(typeof plugin.setup === "function")
  })

  it("text-loader via register file produces correct output", async () => {
    let { runtimeOutput } = await buildAndRunWithRegisterFile(
      "examples/text-loader/register.ts",
      "examples/text-loader/app.ts",
    )

    assert.ok(
      runtimeOutput.includes("Hello from a text file!"),
      `Expected "Hello from a text file!" in output, got: ${runtimeOutput}`,
    )
  })

  it("extensionless-resolve via register file produces correct output", async () => {
    let { runtimeOutput } = await buildAndRunWithRegisterFile(
      "examples/loaders/extensionless-loader-register.ts",
      "examples/fixtures/extensionless-app.ts",
    )

    assert.ok(
      runtimeOutput.includes("Hello, world!"),
      `Expected "Hello, world!" in output, got: ${runtimeOutput}`,
    )
  })
})

// ─── nodeRegisterToEsbuild - register with data ───────────────────────────

describe("nodeRegisterToEsbuild - register with data", () => {
  it("initialize-loader via register file passes data correctly", async () => {
    let { runtimeOutput } = await buildAndRunWithRegisterFile(
      "examples/loaders/initialize-loader-register.ts",
      "examples/fixtures/initialize-app.ts",
    )

    assert.ok(
      runtimeOutput.includes("message: [PREFIXED] This is a message."),
      `Expected "message: [PREFIXED] This is a message." in output, got: ${runtimeOutput}`,
    )
  })
})

// ─── nodeRegisterToEsbuild - registerHooks (sync, in-thread) ──────────────

describe("nodeRegisterToEsbuild - registerHooks", () => {
  it("works with Node", async () => {
    let { stdout } = await exec(
      "node",
      ["--import", "./examples/loaders/sync-marker-register.ts", "examples/fixtures/marker-app.ts"],
      { cwd: rootDir },
    )
    assert.ok(stdout.includes("marker: transformed (sync)"), `Expected sync marker, got: ${stdout}`)
  })

  it("applies hooks a file installs with registerHooks()", async () => {
    let { runtimeOutput } = await buildAndRunWithRegisterFile(
      "examples/loaders/sync-marker-register.ts",
      "examples/fixtures/marker-app.ts",
    )

    assert.ok(
      runtimeOutput.includes("marker: transformed (sync)"),
      `Expected "marker: transformed (sync)" in output, got: ${runtimeOutput}`,
    )
  })
})

// ─── nodeRegisterToEsbuild - load-only loaders ────────────────────────────

describe("nodeRegisterToEsbuild - load-only loaders", () => {
  it("yaml-loader via register file produces correct output", async () => {
    let { runtimeOutput } = await buildAndRunWithRegisterFile(
      "examples/loaders/yaml-loader-register.ts",
      "examples/fixtures/yaml-app.ts",
    )

    assert.ok(
      runtimeOutput.includes("name: my-app"),
      `Expected "name: my-app" in output, got: ${runtimeOutput}`,
    )
    assert.ok(
      runtimeOutput.includes("version: 1.0.0"),
      `Expected "version: 1.0.0" in output, got: ${runtimeOutput}`,
    )
  })
})
