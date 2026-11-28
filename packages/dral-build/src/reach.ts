import { glob } from 'glob';
import { stat } from 'node:fs/promises';
import { join, posix } from 'node:path';
import type { ExportsValue, PackageJson } from 'package-json';

/**
 * Every string target in an exports/imports value: a path, or nested
 * conditions ({ "import": …, "default": … }) and arrays of them. All
 * conditions count, since any of them can be loaded.
 */
function targetsOf(value: ExportsValue | undefined): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap((item) => targetsOf(item));
  if (value !== null && value !== undefined) return Object.values(value).flatMap((item) => targetsOf(item));
  return [];
}

/** A package path from package.json ("./src/x.ts") as a package-relative path ("src/x.ts"). */
function packagePath(path: string): string {
  return posix.normalize(path);
}

/** Files a target with a `*` (from an exports pattern) matches. */
async function expandPattern(packageDir: string, target: string): Promise<string[]> {
  return glob(packagePath(target).replace('*', '**/*'), { cwd: packageDir, nodir: true, posix: true });
}

/**
 * The files package.json points at: main, module, types, bin and exports
 * (patterns expanded). Each comes with the field it is from, for errors.
 */
export async function entryPoints(packageDir: string, packageJson: PackageJson): Promise<{ path: string; from: string }[]> {
  let entries: { path: string; from: string }[] = [];

  for (const field of ['main', 'module', 'types'] as const) {
    const path = packageJson[field];
    if (path !== undefined) {
      entries.push({ path: packagePath(path), from: `"${field}"` });
    }
  }

  const bin = packageJson.bin;
  if (typeof bin === 'string') {
    entries.push({ path: packagePath(bin), from: '"bin"' });
  } else if (bin !== undefined) {
    for (const [name, path] of Object.entries(bin)) {
      entries.push({ path: packagePath(path), from: `"bin" "${name}"` });
    }
  }

  for (const target of targetsOf(packageJson.exports)) {
    if (target.includes('*')) {
      const matches = await expandPattern(packageDir, target);
      if (matches.length === 0) {
        throw new Error(`"exports" pattern ${target} matches no files`);
      }
      entries.push(...matches.map((path) => ({ path, from: `"exports" pattern ${target}` })));
    } else {
      entries.push({ path: packagePath(target), from: '"exports"' });
    }
  }

  return entries;
}

/**
 * Package-relative files an import specifier in `fromFile` points at, or []
 * for a specifier outside the package (a dependency, a node: builtin).
 *
 * - "./x", "../x": relative to the importing file.
 * - "#x": through the "imports" field, patterns included.
 */
export function resolveSpecifier(specifier: string, fromFile: string, packageJson: PackageJson): string[] {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    return [posix.normalize(posix.join(posix.dirname(fromFile), specifier))];
  }

  if (specifier.startsWith('#')) {
    const imports = new Map(Object.entries(packageJson.imports ?? {}));
    if (imports.has(specifier)) {
      return targetsOf(imports.get(specifier)).map(packagePath);
    }
    for (const [key, value] of imports) {
      const star = key.indexOf('*');
      if (star === -1) continue;
      const prefix = key.slice(0, star);
      const suffix = key.slice(star + 1);
      if (specifier.startsWith(prefix) && specifier.endsWith(suffix) && specifier.length >= prefix.length + suffix.length) {
        const match = specifier.slice(prefix.length, specifier.length - suffix.length);
        return targetsOf(value).map((target) => packagePath(target.replaceAll('*', match)));
      }
    }
    throw new Error(`${fromFile}: imports ${specifier}, which the "imports" field in package.json does not map`);
  }

  return [];
}

/**
 * Check a reached path is a file inside the package. `where` says how it
 * was reached, for the error.
 */
export async function checkReachedFile(packageDir: string, path: string, where: string): Promise<void> {
  if (path.startsWith('../') || path === '..' || posix.isAbsolute(path)) {
    throw new Error(`${where} ${path}, which is outside the package`);
  }
  let isDirectory: boolean;
  try {
    isDirectory = (await stat(join(packageDir, path))).isDirectory();
  } catch {
    throw new Error(`${where} ${path}, which does not exist`);
  }
  if (isDirectory) {
    throw new Error(`${where} ${path}, which is a folder (point at a file)`);
  }
}
