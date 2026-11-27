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
export function resolvePackageExport(packageJson: any, subpath: string, conditions: string[]): string | null {
  const exports = packageJson.exports;
  if (exports === undefined || exports === null) {
    if (subpath === '.') {
      return typeof packageJson.main === 'string' ? packageJson.main : null;
    }
    return subpath;
  }

  // "exports": "./x" or a conditions object stands for { ".": … }
  const isSubpathMap =
    typeof exports === 'object' && !Array.isArray(exports) && Object.keys(exports).some((key) => key.startsWith('.'));
  if (!isSubpathMap) {
    return subpath === '.' ? resolveTarget(exports, '', conditions) : null;
  }

  if (Object.hasOwn(exports, subpath) && !subpath.includes('*')) {
    return resolveTarget(exports[subpath], '', conditions);
  }

  // Patterns: the key with the longest part before its "*" wins
  let bestKey: string | null = null;
  let bestMatch = '';
  for (const key of Object.keys(exports)) {
    const star = key.indexOf('*');
    if (star === -1 || key.indexOf('*', star + 1) !== -1) continue;
    const prefix = key.slice(0, star);
    const suffix = key.slice(star + 1);
    if (!subpath.startsWith(prefix) || subpath === prefix) continue;
    if (suffix !== '' && (!subpath.endsWith(suffix) || subpath.length < key.length)) continue;
    if (bestKey === null || comparePatternKeys(bestKey, key) > 0) {
      bestKey = key;
      bestMatch = subpath.slice(prefix.length, subpath.length - suffix.length);
    }
  }
  if (bestKey === null) return null;
  return resolveTarget(exports[bestKey], bestMatch, conditions);
}

/** Node's PATTERN_KEY_COMPARE: positive when `b` should win over `a`. */
function comparePatternKeys(a: string, b: string): number {
  const aBase = a.indexOf('*');
  const bBase = b.indexOf('*');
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
function resolveTarget(target: unknown, match: string, conditions: string[]): string | null {
  if (typeof target === 'string') {
    return target.replaceAll('*', match);
  }
  if (Array.isArray(target)) {
    for (const item of target) {
      const resolved = resolveTarget(item, match, conditions);
      if (resolved !== null) return resolved;
    }
    return null;
  }
  if (typeof target === 'object' && target !== null) {
    for (const [condition, value] of Object.entries(target)) {
      if (condition !== 'default' && !conditions.includes(condition)) continue;
      const resolved = resolveTarget(value, match, conditions);
      if (resolved !== null) return resolved;
    }
    return null;
  }
  return null;
}
