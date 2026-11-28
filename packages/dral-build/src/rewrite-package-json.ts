import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isJsonObject, readJsonObject } from "package-json";
import {
  outputNameFor,
  declarationNameFor,
  isCodeFile,
} from "./output-names.ts";

/**
 * An "exports" (or conditional "imports") value with every path pointed at
 * the output, and a "types" condition for each code file: a subpath's string
 * target becomes `{ types, default }`, a conditions object gets `types` from
 * its first code target.
 */
function rewriteExports(value: unknown): unknown {
  if (typeof value === "string") return outputNameFor(value);
  if (Array.isArray(value)) return value.map((item) => rewriteExports(item));
  if (!isJsonObject(value)) return value;

  let result: Record<string, unknown> = {};
  const isSubpathMap = Object.keys(value).some((key) => key.startsWith("."));
  if (isSubpathMap) {
    for (const [key, target] of Object.entries(value)) {
      if (typeof target === "string" && isCodeFile(target)) {
        result[key] = {
          types: declarationNameFor(target),
          default: outputNameFor(target),
        };
      } else if (typeof target === "string") {
        result[key] = target;
      } else {
        result[key] = rewriteExports(target);
      }
    }
    return result;
  }

  if (!("types" in value)) {
    const firstCode = Object.values(value).find(
      (target): target is string =>
        typeof target === "string" && isCodeFile(target),
    );
    if (firstCode) result.types = declarationNameFor(firstCode);
  }
  for (const [key, target] of Object.entries(value)) {
    if (key === "types") {
      result.types =
        typeof target === "string"
          ? declarationNameFor(target)
          : rewriteExports(target);
    } else {
      result[key] = rewriteExports(target);
    }
  }
  return result;
}

/** The value of one package.json field in the output; undefined leaves the field out. */
function outputField(key: string, value: unknown): unknown {
  switch (key) {
    case "main":
    case "module":
      return outputNameFor(String(value));
    case "types": {
      const typesPath = String(value);
      return /\.(tsx?|mts)$/.test(typesPath)
        ? declarationNameFor(typesPath)
        : value;
    }
    case "bin":
      if (typeof value === "string") return outputNameFor(value);
      if (!isJsonObject(value)) return undefined;
      return Object.fromEntries(
        Object.entries(value).map(([name, path]) => [
          name,
          outputNameFor(String(path)),
        ]),
      );
    case "exports":
      if (typeof value === "string" && !isCodeFile(value)) return value;
      if (typeof value === "string")
        return {
          ".": {
            types: declarationNameFor(value),
            default: outputNameFor(value),
          },
        };
      return rewriteExports(value);
    case "imports":
      if (!isJsonObject(value)) return value;
      return Object.fromEntries(
        Object.entries(value).map(([key, target]) => [
          key,
          typeof target === "string"
            ? outputNameFor(target)
            : isJsonObject(target)
              ? rewriteExports(target)
              : target,
        ]),
      );
    case "devDependencies":
    case "scripts":
    // The output holds exactly what ships: "files" would only leave out compiled code it does not list
    case "files":
      return undefined;
    default:
      return value;
  }
}

/**
 * Write the package.json for the output: paths pointed at the output files,
 * "types" added for code, devDependencies, scripts and files dropped, every
 * other field kept in its place.
 */
export async function rewritePackageJson(
  packageDir: string,
  outDir: string,
): Promise<void> {
  // The raw JSON, not a schema's output: unknown fields keep their place
  const packageJson = await readJsonObject(join(packageDir, "package.json"));

  let outputPackageJson: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(packageJson)) {
    const output = outputField(key, value);
    if (output !== undefined) outputPackageJson[key] = output;
  }

  const main = packageJson.main;
  if (
    typeof main === "string" &&
    !outputPackageJson.types &&
    isCodeFile(main)
  ) {
    outputPackageJson.types = declarationNameFor(main);
  }

  await writeFile(
    join(outDir, "package.json"),
    JSON.stringify(outputPackageJson, null, 2) + "\n",
    "utf-8",
  );
}
