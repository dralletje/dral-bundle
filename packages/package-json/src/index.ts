// STUB: signatures only. The tests in test/ are the spec; replace every
// "not implemented" with the real thing (valibot schemas, no any/as/!).
import * as v from "valibot"

/** A value of "exports" (or of one "imports" entry): a target, null, a fallback list, or conditions/subpaths. */
export type ExportsValue =
  | string
  | null
  | ExportsValue[]
  | { [key: string]: ExportsValue }

/** Recursive schema for ExportsValue. */
export const exportsValueSchema: v.GenericSchema<ExportsValue> = v.lazy(
  () => {
    throw new Error("not implemented")
  },
)

/**
 * package.json: the fields the workspace reads, typed; any other field is
 * kept as it is (a looseObject).
 */
export type PackageJson = {
  name?: string
  version?: string
  private?: boolean
  type?: string
  main?: string
  module?: string
  types?: string
  bin?: string | Record<string, string>
  exports?: ExportsValue
  imports?: Record<string, ExportsValue>
  files?: string[]
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependenciesMeta?: Record<string, { optional?: boolean }>
  [key: string]: unknown
}

export const packageJsonSchema: v.GenericSchema<unknown, PackageJson> = v.lazy(
  () => {
    throw new Error("not implemented")
  },
)

/**
 * Parse the text of the package.json at `path`. Throws an Error whose
 * message starts with `${path}: ` on invalid JSON, on JSON that is not an
 * object, and on a field of the wrong type (the message then names the
 * field in double quotes, e.g. `/x/package.json: "bin" ...`). Keeps the
 * source's key order.
 */
export function parsePackageJson(text: string, path: string): PackageJson {
  throw new Error("not implemented")
}

/** Read and parse `<dir>/package.json` (errors as parsePackageJson's, with that path). */
export async function readPackageJson(dir: string): Promise<PackageJson> {
  throw new Error("not implemented")
}
