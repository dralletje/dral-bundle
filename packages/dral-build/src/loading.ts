import { readFile } from "node:fs/promises";
import { join, posix, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startHooksWorker } from "node-hooks-worker";
import type { LoadAnswer } from "node-hooks-worker";
import { defaultFormat } from "./output-names.ts";

export type Loaded =
  | {
      ok: true;
      format: string | undefined;
      source: string;
      fromLoader: boolean;
    }
  | { ok: false; error: string; code?: string };

/**
 * How the build loads the package's files: as Node would run them, with
 * the package's `--import` loaders (see package-loaders) when it has any.
 */
export interface Loading {
  hasLoaders: boolean;
  /** What Node runs for a file: its format and source. */
  load(file: string, attributes: Map<string, string>): Promise<Loaded>;
  /**
   * For a file Node cannot run as it is (a .txt, a .yaml): the module a
   * loader turns it into with these import attributes, or null when no
   * loader does.
   */
  loaderModule(
    file: string,
    attributes: Map<string, string>,
  ): Promise<{ format: string; source: string } | null>;
  /**
   * A relative import as the loaders resolve it: the package file they point
   * it at instead of the one it names (null when they leave it alone), and
   * the import attributes Node keeps the module under, which a resolve hook
   * may change (only `type` matters to the build).
   */
  resolve(
    specifier: string,
    fromFile: string,
    attributes: Map<string, string>,
  ): Promise<{ target: string | null; attributes: Map<string, string> }>;
  close(): Promise<void>;
  /** The same as close(), for `await using`. */
  [Symbol.asyncDispose](): Promise<void>;
}

/** Without loaders: the file from disk, Node's format for its extension. */
export function plainLoading(packageDir: string): Loading {
  return {
    hasLoaders: false,
    async load(file) {
      const format = defaultFormat(file);
      if (format === undefined) {
        return {
          ok: false,
          error: `Unknown file extension "${posix.extname(file)}" for ${file}`,
          code: "ERR_UNKNOWN_FILE_EXTENSION",
        };
      }
      return {
        ok: true,
        format,
        source: await readFile(join(packageDir, file), "utf-8"),
        fromLoader: false,
      };
    },
    async loaderModule() {
      return null;
    },
    async resolve(_specifier, _fromFile, attributes) {
      return { target: null, attributes };
    },
    async close() {},
    async [Symbol.asyncDispose]() {},
  };
}

function sameAnswer(a: LoadAnswer, b: LoadAnswer): boolean {
  return a.ok && b.ok && a.format === b.format && a.source === b.source;
}

const moduleFormats = new Set([
  "module",
  "commonjs",
  "module-typescript",
  "commonjs-typescript",
]);

/**
 * With loaders: two workers (see node-hooks-worker), one with the package's
 * loaders installed and one as plain Node, so the build can tell what the
 * loaders change.
 */
export async function hooksLoading(
  packageDir: string,
  specifiers: string[],
): Promise<Loading> {
  let [hooked, plain] = await Promise.all([
    startHooksWorker({
      kind: "import",
      specifiers,
      parentURL: pathToFileURL(packageDir + sep).href,
    }),
    startHooksWorker({ kind: "none" }),
  ]);
  const urlOf = (file: string) => pathToFileURL(join(packageDir, file)).href;

  return {
    hasLoaders: true,
    async load(file, attributes) {
      const url = urlOf(file);
      const requested = Object.fromEntries(attributes);
      const [answer, plainAnswer] = await Promise.all([
        hooked.load(url, requested),
        plain.load(url, requested),
      ]);
      if (!answer.ok) return answer;
      // A null source (CommonJS under register()) means Node reads the file itself
      const source =
        answer.source ?? (await readFile(join(packageDir, file), "utf-8"));
      return {
        ok: true,
        format: answer.format,
        source,
        fromLoader: !sameAnswer(answer, plainAnswer),
      };
    },
    async loaderModule(file, attributes) {
      const url = urlOf(file);
      const requested = Object.fromEntries(attributes);
      const [hookedAnswer, plainAnswer] = await Promise.all([
        hooked.load(url, requested),
        plain.load(url, requested),
      ]);
      if (!hookedAnswer.ok || sameAnswer(hookedAnswer, plainAnswer))
        return null;
      if (
        hookedAnswer.format == null ||
        !moduleFormats.has(hookedAnswer.format) ||
        hookedAnswer.source == null
      )
        return null;
      return { format: hookedAnswer.format, source: hookedAnswer.source };
    },
    async resolve(specifier, fromFile, attributes) {
      const parentURL = urlOf(fromFile);
      const requested = Object.fromEntries(attributes);
      const [hookedAnswer, plainAnswer] = await Promise.all([
        hooked.resolve(specifier, parentURL, requested),
        plain.resolve(specifier, parentURL, requested),
      ]);
      // When neither can resolve it, the build reports the missing file itself
      if (!hookedAnswer.ok) {
        if (!plainAnswer.ok) return { target: null, attributes };
        throw new Error(
          `${fromFile}: a loader fails to resolve "${specifier}": ${hookedAnswer.error}`,
        );
      }
      const resolvedAttributes =
        hookedAnswer.importAttributes === undefined
          ? attributes
          : new Map(Object.entries(hookedAnswer.importAttributes));
      if (plainAnswer.ok && hookedAnswer.url === plainAnswer.url)
        return { target: null, attributes: resolvedAttributes };

      const url = new URL(hookedAnswer.url);
      if (url.protocol !== "file:") {
        throw new Error(
          `${fromFile}: a loader resolves "${specifier}" to ${url.href}, which is not a file: not supported yet`,
        );
      }
      if (url.search !== "" || url.hash !== "") {
        throw new Error(
          `${fromFile}: a loader resolves "${specifier}" to ${url.href}, with a query or fragment: not supported yet`,
        );
      }
      const target = relative(packageDir, fileURLToPath(url))
        .split(sep)
        .join(posix.sep);
      if (target.startsWith("../")) {
        throw new Error(
          `${fromFile}: a loader resolves "${specifier}" to ${target}, which is outside the package`,
        );
      }
      return { target, attributes: resolvedAttributes };
    },
    async close() {
      await Promise.all([hooked.close(), plain.close()]);
    },
    async [Symbol.asyncDispose]() {
      await Promise.all([
        hooked[Symbol.asyncDispose](),
        plain[Symbol.asyncDispose](),
      ]);
    },
  };
}
