import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as v from "valibot";

/** A value of "exports" (or of one "imports" entry): a target, null, a fallback list, or conditions/subpaths. */
export type ExportsValue =
  | string
  | null
  | ExportsValue[]
  | { [key: string]: ExportsValue };

/** Recursive schema for ExportsValue. */
export const exportsValueSchema: v.GenericSchema<ExportsValue> = v.lazy(() =>
  v.union([
    v.string(),
    v.null(),
    v.array(exportsValueSchema),
    v.record(v.string(), exportsValueSchema),
  ]),
);

/**
 * package.json: the fields the workspace reads, typed; any other field is
 * kept as it is (a looseObject).
 */
export type PackageJson = {
  name?: string;
  version?: string;
  private?: boolean;
  type?: string;
  main?: string;
  module?: string;
  types?: string;
  bin?: string | Record<string, string>;
  exports?: ExportsValue;
  imports?: Record<string, ExportsValue>;
  files?: string[];
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  [key: string]: unknown;
};

const stringRecord = v.record(v.string(), v.string());

export const packageJsonSchema: v.GenericSchema<unknown, PackageJson> = v.pipe(
  // A looseObject accepts an array
  v.custom<unknown>(
    (input) => !Array.isArray(input),
    "Invalid type: Expected Object but received Array",
  ),
  v.looseObject({
    name: v.optional(v.string()),
    version: v.optional(v.string()),
    private: v.optional(v.boolean()),
    type: v.optional(v.string()),
    main: v.optional(v.string()),
    module: v.optional(v.string()),
    types: v.optional(v.string()),
    bin: v.optional(v.union([v.string(), stringRecord])),
    exports: v.optional(exportsValueSchema),
    imports: v.optional(v.record(v.string(), exportsValueSchema)),
    files: v.optional(v.array(v.string())),
    scripts: v.optional(stringRecord),
    dependencies: v.optional(stringRecord),
    devDependencies: v.optional(stringRecord),
    peerDependencies: v.optional(stringRecord),
    optionalDependencies: v.optional(stringRecord),
    peerDependenciesMeta: v.optional(
      v.record(
        v.string(),
        v.looseObject({ optional: v.optional(v.boolean()) }),
      ),
    ),
  }),
  // A looseObject accepts an array
);

/** Whether `value` is a valid package.json (narrows without reordering its keys). */
function isPackageJson(value: unknown): value is PackageJson {
  return v.safeParse(packageJsonSchema, value).success;
}

/**
 * Parse the text of the package.json at `path`. Throws an Error whose
 * message starts with `${path}: ` on invalid JSON, on JSON that is not an
 * object, and on a field of the wrong type (the message then names the
 * field in double quotes, e.g. `/x/package.json: "bin" ...`). Keeps the
 * source's key order.
 */
export function parsePackageJson(text: string, path: string): PackageJson {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${path}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  // Return the parsed JSON itself: the schema's output reorders the keys
  if (isPackageJson(data)) return data;
  const issue = v.safeParse(packageJsonSchema, data).issues?.[0];
  if (issue === undefined) throw new Error(`${path}: invalid package.json`);
  const dotPath = v.getDotPath(issue);
  throw new Error(
    dotPath === null ?
      `${path}: ${issue.message}`
    : `${path}: "${dotPath}" ${issue.message}`,
  );
}

/** Read and parse `<dir>/package.json` (errors as parsePackageJson's, with that path). */
export async function readPackageJson(dir: string): Promise<PackageJson> {
  const path = join(dir, "package.json");
  return parsePackageJson(await readFile(path, "utf8"), path);
}
