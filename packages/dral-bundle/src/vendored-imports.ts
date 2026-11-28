import { posix } from "node:path";
import { resolvePackageExport } from "package-exports";
import { outputNameFor } from "@dral/build";
import type { MapSpecifier } from "@dral/build";
import type { WorkspaceMember } from "workspace-plan";

/** "@scope/name/sub/path" as its package name and subpath ("./sub/path"). */
function splitSpecifier(specifier: string): { name: string; subpath: string } {
  const parts = specifier.split("/");
  const nameLength = specifier.startsWith("@") ? 2 : 1;
  const name = parts.slice(0, nameLength).join("/");
  const rest = parts.slice(nameLength);
  return { name, subpath: rest.length === 0 ? "." : `./${rest.join("/")}` };
}

/**
 * The MapSpecifier for a package whose output lands at `outputFolder` (""
 * for the bundled package itself, "vendor/<name>" for a vendored one): an
 * import of a vendored package becomes a relative path to the file it
 * resolves to in `vendor/<name>/`, through that package's own "exports"
 * (or "main"), named as dral-build writes it (src/greet.ts: src/greet.ts.js).
 *
 * Only "exports" or "main" count: dral-build ships what those reach, so a
 * deep import into a package without "exports" fails here rather than in
 * the published package.
 */
export function vendoredImports(
  outputFolder: string,
  vendored: WorkspaceMember[],
): MapSpecifier {
  const byName = new Map(vendored.map((member) => [member.name, member]));

  return (specifier, fromFile) => {
    if (specifier.startsWith("node:")) return undefined;
    const { name, subpath } = splitSpecifier(specifier);
    const member = byName.get(name);
    if (member === undefined) return undefined;

    if (member.packageJson.exports == null && subpath !== ".") {
      throw new Error(
        `${fromFile}: imports "${specifier}", but "${name}" has no "exports": only its main is part of the bundle. Add "${subpath}" to its "exports"`,
      );
    }
    const target = resolvePackageExport(member.packageJson, subpath, [
      "node",
      "import",
    ]);
    if (target === null) {
      throw new Error(
        `${fromFile}: imports "${specifier}", which "${name}" does not export`,
      );
    }

    const compiled = outputNameFor(posix.normalize(target));
    const targetInOutput = posix.join("vendor", name, compiled);
    const importerInOutput = posix.join(outputFolder, posix.dirname(fromFile));
    const relative = posix.relative(importerInOutput, targetInOutput);
    return relative.startsWith("../") ? relative : `./${relative}`;
  };
}
