import type { ExportsValue } from "package-json";

/**
 * The file a package subpath points at through the package's own
 * package.json, as Node's ESM resolver finds it (PACKAGE_EXPORTS_RESOLVE),
 * without a node_modules folder: for packages read from their source.
 *
 * `subpath` is "." for the package itself, or "./x" for "<name>/x".
 * `conditions` are the export conditions that apply, e.g. ["node", "import"];
 * "default" always applies. Returns the target as written in package.json
 * ("./src/x.ts"), or null when the package does not export the subpath.
 *
 * Without "exports": "." is "main" (or null without one), and any other
 * subpath is the file at that path, as Node allows.
 */
export function resolvePackageExport(
  packageJson: { exports?: ExportsValue; main?: string },
  subpath: string,
  conditions: string[],
): string | null {
  const exports = packageJson.exports;
  if (exports === undefined || exports === null) {
    if (subpath === ".") {
      return packageJson.main ?? null;
    }
    return subpath;
  }

  // "exports": "./x" or a conditions object stands for { ".": … }
  const subpaths = subpathMapOf(exports);
  if (subpaths === null) {
    return subpath === "." ? resolveTarget(exports, "", conditions) : null;
  }

  const matched = matchSubpath(subpaths.keys(), subpath);
  if (matched === null) return null;
  return resolveTarget(subpaths.get(matched.key), matched.match, conditions);
}

/**
 * The key of an "exports" subpath map or an "imports" map that `subpath`
 * ("./x" or "#x") goes through, as Node picks it: the key itself, else the
 * `*` pattern with the longest part before its `*`. `match` is what the `*`
 * stands for ("" for an exact key); null when no key matches.
 */
export function matchSubpath(
  keys: Iterable<string>,
  subpath: string,
): { key: string; match: string } | null {
  let bestKey: string | null = null;
  let bestMatch = "";
  for (const key of keys) {
    if (key === subpath && !subpath.includes("*")) return { key, match: "" };
    const star = key.indexOf("*");
    if (star === -1 || key.indexOf("*", star + 1) !== -1) continue;
    const prefix = key.slice(0, star);
    const suffix = key.slice(star + 1);
    if (!subpath.startsWith(prefix) || subpath === prefix) continue;
    if (
      suffix !== "" &&
      (!subpath.endsWith(suffix) || subpath.length < key.length)
    )
      continue;
    if (bestKey === null || comparePatternKeys(bestKey, key) > 0) {
      bestKey = key;
      bestMatch = subpath.slice(prefix.length, subpath.length - suffix.length);
    }
  }
  return bestKey === null ? null : { key: bestKey, match: bestMatch };
}

/** `exports` as a map of subpaths ({ ".": …, "./x": … }), or null when it is a target or conditions. */
function subpathMapOf(exports: ExportsValue): Map<string, ExportsValue> | null {
  if (typeof exports === "string" || exports === null || Array.isArray(exports))
    return null;
  return Object.keys(exports).some((key) => key.startsWith("."))
    ? new Map(Object.entries(exports))
    : null;
}

/** Node's PATTERN_KEY_COMPARE: positive when `b` should win over `a`. */
function comparePatternKeys(a: string, b: string): number {
  const aBase = a.indexOf("*");
  const bBase = b.indexOf("*");
  if (aBase < bBase) return 1;
  if (bBase < aBase) return -1;
  if (a.length < b.length) return 1;
  if (b.length < a.length) return -1;
  return 0;
}

/**
 * A target: a path ("*" replaced by `match`), an array (the first that
 * resolves), a conditions object (the first key, in order, that applies and
 * resolves), or null (not exported).
 */
function resolveTarget(
  target: ExportsValue | undefined,
  match: string,
  conditions: string[],
): string | null {
  if (typeof target === "string") {
    return target.replaceAll("*", match);
  }
  if (Array.isArray(target)) {
    for (const item of target) {
      const resolved = resolveTarget(item, match, conditions);
      if (resolved !== null) return resolved;
    }
    return null;
  }
  if (target !== null && target !== undefined) {
    for (const [condition, value] of Object.entries(target)) {
      if (condition !== "default" && !conditions.includes(condition)) continue;
      const resolved = resolveTarget(value, match, conditions);
      if (resolved !== null) return resolved;
    }
    return null;
  }
  return null;
}
