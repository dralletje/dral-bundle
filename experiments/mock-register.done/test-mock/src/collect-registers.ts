import { mock } from "node:test"

/**
 * Represents a normalized register() call captured from a module.
 */
export interface RegisterCall {
  specifier: string
  parentURL: string
  data?: unknown
}

/**
 * Dynamically imports the given file while mocking `node:module`'s `register` function,
 * then returns all captured `register()` calls in a normalized form.
 *
 * IMPORTANT: This function requires Node's `--experimental-test-module-mocks` flag to be set,
 * since it uses `mock.module()` from `node:test`.
 *
 * Handles both calling conventions:
 * - `register(specifier, parentURL_string)`
 * - `register(specifier, { parentURL, data })`
 *
 * The returned `specifier` is the raw string passed to `register()` (not resolved).
 */
export async function collect_registers(filePath: string): Promise<RegisterCall[]> {
  const registerSpy = mock.fn()
  mock.module("node:module", { namedExports: { register: registerSpy } })

  try {
    await import(filePath)

    const calls: RegisterCall[] = []
    for (const call of registerSpy.mock.calls) {
      const [specifier, secondArg] = call.arguments
      let parentURL: string
      let data: unknown | undefined

      if (typeof secondArg === "string") {
        parentURL = secondArg
      } else if (secondArg && typeof secondArg === "object") {
        parentURL = secondArg.parentURL
        data = secondArg.data
      } else {
        throw new Error(`Unexpected second argument to register(): ${secondArg}`)
      }

      const result: RegisterCall = {
        specifier,
        parentURL,
      }
      if (data !== undefined) {
        result.data = data
      }
      calls.push(result)
    }

    return calls
  } finally {
    mock.restoreAll()
  }
}
