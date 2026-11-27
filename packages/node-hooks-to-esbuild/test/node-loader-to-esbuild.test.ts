import { describe, it } from "node:test"
import assert from "node:assert/strict"
import * as esbuild from "esbuild"
import path from "node:path"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { nodeLoaderToEsbuild } from "../src/index.ts"

let exec = promisify(execFile)
let rootDir = new URL("..", import.meta.url).pathname

/**
 * Helper: run an app with a Node ESM loader and capture stdout.
 */
async function runWithNodeLoader(
  registerPath: string,
  appPath: string,
): Promise<string> {
  let { stdout } = await exec("node", ["--import", registerPath, appPath], {
    cwd: rootDir,
  })
  return stdout.trim()
}

/**
 * Helper: build an app with nodeLoaderToEsbuild, then run the bundle and
 * capture stdout. Returns both the bundle source and the runtime output.
 */
async function buildAndRunWithConvertedLoader(
  loaderHooksPath: string,
  appPath: string,
  loaderOptions?: { data?: unknown },
): Promise<{ bundleSource: string; runtimeOutput: string }> {
  let plugin = nodeLoaderToEsbuild(path.resolve(rootDir, loaderHooksPath), loaderOptions)

  let result = await esbuild.build({
    entryPoints: [path.resolve(rootDir, appPath)],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    plugins: [plugin],
    logLevel: "silent",
  })

  if (result.errors.length > 0) {
    throw new Error(
      `esbuild errors:\n${result.errors.map((e) => e.text).join("\n")}`,
    )
  }

  let bundleSource = result.outputFiles[0]!.text

  // Write to a temp file and run it
  let tmpDir = path.resolve(rootDir, "test/.tmp")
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

/**
 * Helper: attempt to build with nodeLoaderToEsbuild. Returns the error
 * if the build fails, or null if it succeeds.
 */
async function tryBuildWithConvertedLoader(
  loaderHooksPath: string,
  appPath: string,
  loaderOptions?: { data?: unknown },
): Promise<{ success: true; bundleSource: string } | { success: false; error: string }> {
  try {
    let plugin = nodeLoaderToEsbuild(path.resolve(rootDir, loaderHooksPath), loaderOptions)

    let result = await esbuild.build({
      entryPoints: [path.resolve(rootDir, appPath)],
      bundle: true,
      write: false,
      format: "esm",
      platform: "node",
      plugins: [plugin],
      logLevel: "silent",
    })

    if (result.errors.length > 0) {
      return {
        success: false,
        error: `esbuild errors:\n${result.errors.map((e) => e.text).join("\n")}`,
      }
    }

    return { success: true, bundleSource: result.outputFiles[0]!.text }
  } catch (err: any) {
    return { success: false, error: err.message ?? String(err) }
  }
}

// ─── Original text-loader (baseline, known working) ─────────────────────────

describe("0. text-loader (baseline)", () => {
  it("builds and produces correct output via nodeLoaderToEsbuild", async () => {
    let nodeOutput = await runWithNodeLoader(
      "./examples/text-loader/register.ts",
      "examples/text-loader/app.ts",
    )

    let { runtimeOutput } = await buildAndRunWithConvertedLoader(
      "examples/text-loader/text-loader-hooks.ts",
      "examples/text-loader/app.ts",
    )

    // Both should contain the greeting
    assert.ok(nodeOutput.includes("Hello from a text file!"))
    assert.ok(runtimeOutput.includes("Hello from a text file!"))
  })
})

// ─── 1. yaml-loader (load-only, no resolve hook) ────────────────────────────

describe("1. yaml-loader (load-only, file extension match)", () => {
  it("works with Node ESM loader", async () => {
    let output = await runWithNodeLoader(
      "./examples/loaders/yaml-loader-register.ts",
      "examples/fixtures/yaml-app.ts",
    )
    assert.ok(output.includes("name: my-app"))
    assert.ok(output.includes("version: 1.0.0"))
  })

  it("works via nodeLoaderToEsbuild", async () => {
    let result = await tryBuildWithConvertedLoader(
      "examples/loaders/yaml-loader-hooks.ts",
      "examples/fixtures/yaml-app.ts",
    )

    if (!result.success) {
      console.log("  FAIL (build):", result.error)
      assert.fail(`Build failed: ${result.error}`)
    }

    let { runtimeOutput } = await buildAndRunWithConvertedLoader(
      "examples/loaders/yaml-loader-hooks.ts",
      "examples/fixtures/yaml-app.ts",
    )
    assert.ok(runtimeOutput.includes("name: my-app"), `Expected "name: my-app" in output, got: ${runtimeOutput}`)
    assert.ok(runtimeOutput.includes("version: 1.0.0"), `Expected "version: 1.0.0" in output, got: ${runtimeOutput}`)
  })
})

// ─── 2. virtual-modules (bare specifier → synthetic module) ──────────────────

describe("2. virtual-modules (bare specifier, no file on disk)", () => {
  it("works with Node ESM loader", async () => {
    let output = await runWithNodeLoader(
      "./examples/loaders/virtual-loader-register.ts",
      "examples/fixtures/virtual-app.ts",
    )
    assert.ok(output.includes("env: production test-app"))
    assert.ok(output.includes("build time: 2025-01-01T00:00:00Z"))
  })

  it("works via nodeLoaderToEsbuild", async () => {
    let result = await tryBuildWithConvertedLoader(
      "examples/loaders/virtual-loader-hooks.ts",
      "examples/fixtures/virtual-app.ts",
    )

    if (!result.success) {
      console.log("  FAIL (build):", result.error)
      assert.fail(`Build failed: ${result.error}`)
    }

    let { runtimeOutput } = await buildAndRunWithConvertedLoader(
      "examples/loaders/virtual-loader-hooks.ts",
      "examples/fixtures/virtual-app.ts",
    )
    assert.ok(runtimeOutput.includes("env: production test-app"), `Expected env output, got: ${runtimeOutput}`)
    assert.ok(runtimeOutput.includes("build time: 2025-01-01T00:00:00Z"), `Expected timestamp output, got: ${runtimeOutput}`)
  })
})

// ─── 3. css-modules (load-only, .module.css → JS) ───────────────────────────

describe("3. css-modules (.module.css → JS with class mappings)", () => {
  it("works with Node ESM loader", async () => {
    let output = await runWithNodeLoader(
      "./examples/loaders/css-modules-loader-register.ts",
      "examples/fixtures/css-app.ts",
    )
    assert.ok(output.includes("header class: header_scoped"))
    assert.ok(output.includes("container class: container_scoped"))
    assert.ok(output.includes("button class: button_scoped"))
  })

  it("works via nodeLoaderToEsbuild", async () => {
    let result = await tryBuildWithConvertedLoader(
      "examples/loaders/css-modules-loader-hooks.ts",
      "examples/fixtures/css-app.ts",
    )

    if (!result.success) {
      console.log("  FAIL (build):", result.error)
      assert.fail(`Build failed: ${result.error}`)
    }

    let { runtimeOutput } = await buildAndRunWithConvertedLoader(
      "examples/loaders/css-modules-loader-hooks.ts",
      "examples/fixtures/css-app.ts",
    )
    assert.ok(runtimeOutput.includes("header class: header_scoped"), `Expected header_scoped, got: ${runtimeOutput}`)
    assert.ok(runtimeOutput.includes("container class: container_scoped"), `Expected container_scoped, got: ${runtimeOutput}`)
  })
})

// ─── 4. http-loader (custom protocol: https:// URLs) ────────────────────────

describe("4. http-loader (https:// URL imports)", () => {
  it("works with Node ESM loader", async () => {
    let output = await runWithNodeLoader(
      "./examples/loaders/http-loader-register.ts",
      "examples/fixtures/http-app.ts",
    )
    assert.ok(output.includes("greeting: Hello from the internet!"))
    assert.ok(output.includes("2 + 3 = 5"))
    assert.ok(output.includes("4 * 5 = 20"))
  })

  it("works via nodeLoaderToEsbuild", async () => {
    let result = await tryBuildWithConvertedLoader(
      "examples/loaders/http-loader-hooks.ts",
      "examples/fixtures/http-app.ts",
    )

    if (!result.success) {
      console.log("  FAIL (build):", result.error)
      assert.fail(`Build failed: ${result.error}`)
    }

    let { runtimeOutput } = await buildAndRunWithConvertedLoader(
      "examples/loaders/http-loader-hooks.ts",
      "examples/fixtures/http-app.ts",
    )
    assert.ok(runtimeOutput.includes("greeting: Hello from the internet!"), `Expected greeting, got: ${runtimeOutput}`)
    assert.ok(runtimeOutput.includes("2 + 3 = 5"), `Expected math, got: ${runtimeOutput}`)
  })
})

// ─── 5. transform-loader (source-to-source transform on .ts files) ──────────

describe("5. transform-loader (source-to-source transform)", () => {
  it("works with Node ESM loader", async () => {
    let output = await runWithNodeLoader(
      "./examples/loaders/transform-loader-register.ts",
      "examples/fixtures/transform-app.ts",
    )
    assert.ok(output.includes("2 + 3 = 5"))
    assert.ok(output.includes("4 * 5 = 20"))
  })

  it("works via nodeLoaderToEsbuild", async () => {
    let result = await tryBuildWithConvertedLoader(
      "examples/loaders/transform-loader-hooks.ts",
      "examples/fixtures/transform-app.ts",
    )

    if (!result.success) {
      console.log("  FAIL (build):", result.error)
      assert.fail(`Build failed: ${result.error}`)
    }

    let { runtimeOutput } = await buildAndRunWithConvertedLoader(
      "examples/loaders/transform-loader-hooks.ts",
      "examples/fixtures/transform-app.ts",
    )
    assert.ok(runtimeOutput.includes("2 + 3 = 5"), `Expected math output, got: ${runtimeOutput}`)
    assert.ok(runtimeOutput.includes("4 * 5 = 20"), `Expected math output, got: ${runtimeOutput}`)
  })
})

// ─── 6. extensionless-resolve (resolve-only, adds .ts extension) ─────────────

describe("6. extensionless-resolve (resolve-only, adds .ts)", () => {
  it("works with Node ESM loader", async () => {
    let output = await runWithNodeLoader(
      "./examples/loaders/extensionless-loader-register.ts",
      "examples/fixtures/extensionless-app.ts",
    )
    assert.ok(output.includes("Hello, world!"))
  })

  it("works via nodeLoaderToEsbuild", async () => {
    let result = await tryBuildWithConvertedLoader(
      "examples/loaders/extensionless-loader-hooks.ts",
      "examples/fixtures/extensionless-app.ts",
    )

    if (!result.success) {
      console.log("  FAIL (build):", result.error)
      assert.fail(`Build failed: ${result.error}`)
    }

    let { runtimeOutput } = await buildAndRunWithConvertedLoader(
      "examples/loaders/extensionless-loader-hooks.ts",
      "examples/fixtures/extensionless-app.ts",
    )
    assert.ok(runtimeOutput.includes("Hello, world!"), `Expected greeting, got: ${runtimeOutput}`)
  })
})

// ─── 7. initialize-loader (uses initialize hook for config) ──────────────────

describe("7. initialize-loader (initialize hook with config)", () => {
  it("works with Node ESM loader", async () => {
    let output = await runWithNodeLoader(
      "./examples/loaders/initialize-loader-register.ts",
      "examples/fixtures/initialize-app.ts",
    )
    assert.ok(output.includes("message: [PREFIXED] This is a message."))
  })

  it("works via nodeLoaderToEsbuild", async () => {
    let initData = { data: { prefix: "[PREFIXED] " } }

    let result = await tryBuildWithConvertedLoader(
      "examples/loaders/initialize-loader-hooks.ts",
      "examples/fixtures/initialize-app.ts",
      initData,
    )

    if (!result.success) {
      console.log("  FAIL (build):", result.error)
      assert.fail(`Build failed: ${result.error}`)
    }

    let { runtimeOutput } = await buildAndRunWithConvertedLoader(
      "examples/loaders/initialize-loader-hooks.ts",
      "examples/fixtures/initialize-app.ts",
      initData,
    )
    assert.ok(
      runtimeOutput.includes("message: [PREFIXED] This is a message."),
      `Expected prefixed message, got: ${runtimeOutput}`,
    )
  })
})


// ─── 8. marker-loader (transform without shortCircuit) ──────────────────────

describe("8. marker-loader (transform that returns without shortCircuit)", () => {
  it("works with Node ESM loader", async () => {
    let output = await runWithNodeLoader(
      "./examples/loaders/marker-loader-register.ts",
      "examples/fixtures/marker-app.ts",
    )
    assert.ok(output.includes("marker: transformed"), `Expected transformed marker, got: ${output}`)
  })

  it("works via nodeLoaderToEsbuild", async () => {
    let { runtimeOutput } = await buildAndRunWithConvertedLoader(
      "examples/loaders/marker-loader-hooks.ts",
      "examples/fixtures/marker-app.ts",
    )
    assert.ok(
      runtimeOutput.includes("marker: transformed"),
      `Expected transformed marker, got: ${runtimeOutput}`,
    )
  })
})
