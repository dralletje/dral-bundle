/**
 * A transform loader written the way most real ones are: it calls nextLoad()
 * and returns a modified copy WITHOUT `shortCircuit`. In Node that result is
 * final all the same; the converter must not throw it away.
 *
 * It replaces __LOADER_MARKER__ in .ts sources, so the output shows whether
 * the transform ran.
 */

type LoadContext = { format?: string; importAttributes: Record<string, string> }
type LoadResult = { format: string; source: string | ArrayBuffer; shortCircuit?: boolean }
type NextLoad = (url: string, context: LoadContext) => Promise<LoadResult>

export async function load(url: string, context: LoadContext, nextLoad: NextLoad) {
  let result = await nextLoad(url, context)
  if (!url.endsWith(".ts")) {
    return result
  }
  let source =
    typeof result.source === "string"
      ? result.source
      : new TextDecoder().decode(result.source)
  return { ...result, source: source.replaceAll("__LOADER_MARKER__", "transformed") }
}
