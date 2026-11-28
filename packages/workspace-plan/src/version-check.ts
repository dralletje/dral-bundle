import semver from "semver";

/** Two ranges as one: the same text, or the one that is a subset of the other; null when neither. */
function narrowerRange(range1: string, range2: string): string | null {
  if (range1 === range2) return range1;
  try {
    if (semver.subset(range1, range2)) return range1;
    if (semver.subset(range2, range1)) return range2;
  } catch {
    // A range semver cannot read only merges with the same text
  }
  return null;
}

/**
 * The dependencies of several packages (`field` of each) as one map: for a
 * dependency listed more than once, the range that is a subset of every
 * other. Sorted by name, as npm writes them. Throws, listing who wants
 * which range, when there is no such range: ranges that do not overlap,
 * overlap only in part, or are not semver and differ.
 */
export function mergeRanges(
  listings: { name: string; ranges: Map<string, string> }[],
  field: string,
): Map<string, string> {
  let sources = new Map<string, { name: string; range: string }[]>();
  for (const listing of listings) {
    for (const [dependency, range] of listing.ranges) {
      sources.getOrInsert(dependency, []).push({ name: listing.name, range });
    }
  }

  let merged = new Map<string, string>();
  let conflicts: string[] = [];
  for (const [dependency, listedBy] of sources) {
    let range: string | null = listedBy[0]?.range ?? null;
    for (const source of listedBy.slice(1)) {
      if (range === null) break;
      range = narrowerRange(range, source.range);
    }
    if (range === null) {
      conflicts.push(
        `  ${dependency}:\n${listedBy.map((source) => `    - ${source.name}: ${source.range}`).join("\n")}`,
      );
    } else {
      merged.set(dependency, range);
    }
  }

  if (conflicts.length > 0) {
    throw new Error(
      `Version conflicts detected in ${field}:\n\n${conflicts.join("\n\n")}\n\n` +
        `The published package.json can list one range per dependency: one of the ranges must be within all the others.`,
    );
  }
  return new Map([...merged].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
