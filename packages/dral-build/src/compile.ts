import { mkdir, stat, writeFile, copyFile } from "node:fs/promises";
import { dirname, isAbsolute, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync, Visitor } from "oxc-parser";
import type {
  Node,
  Expression,
  ImportAttribute,
  ImportDeclaration,
  ExportAllDeclaration,
  ExportNamedDeclaration,
  NewExpression,
} from "oxc-parser";
import * as v from "valibot";
import MagicString from "magic-string";
import remapping from "@jridgewell/remapping";
import { stripTypes, TypeScriptSyntaxError } from "strip-types";
import {
  resolveSpecifier,
  checkReachedFile,
  isRelativeSpecifier,
} from "./reach.ts";
import { outputNameFor, isCodeFile, isCommonJsFile } from "./output-names.ts";
import type { PackageJson } from "package-json";
import type { Loading } from "./loading.ts";
import type { MapSpecifier } from "./index.ts";

/**
 * Something the build writes to the output:
 * - code: a file Node runs (TypeScript stripped), at outputNameFor(path)
 * - asset: a file copied as it is
 * - module: the module a loader makes of a file Node cannot run as it is
 *   (a .txt, a .yaml), for these import attributes, at `output`
 *   ("data.yaml.js", "data.yaml.text.js" for `type: "text"`)
 */
export type Item =
  | { kind: "code"; path: string }
  | { kind: "asset"; path: string }
  | {
      kind: "module";
      path: string;
      attributes: Map<string, string>;
      output: string;
    };

export function outputOf(item: Item): string {
  if (item.kind === "code") return outputNameFor(item.path);
  if (item.kind === "asset") return item.path;
  return item.output;
}

export interface CompileContext {
  packageDir: string;
  outDir: string;
  packageJson: PackageJson;
  loading: Loading;
  mapSpecifier: MapSpecifier;
  /** The package's `bin` files: their code gets a shebang when it has none. */
  binFiles: Set<string>;
}

function literalString(node: Node | null | undefined): string | undefined {
  if (node == null) return undefined;
  if (node.type === "Literal" && typeof node.value === "string")
    return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0)
    return node.quasis[0]?.value.cooked ?? undefined;
  return undefined;
}

function isImportMeta(node: Node | null | undefined): boolean {
  return (
    node?.type === "MetaProperty" &&
    node.meta.name === "import" &&
    node.property.name === "meta"
  );
}

/**
 * "./x.ts?v=2" as its path and what follows it ("?v=2"). The first
 * character is never a suffix: "#incubator/x.ts" starts with its own "#".
 */
function splitSuffix(specifier: string): { base: string; suffix: string } {
  const after = specifier.slice(1).search(/[?#]/);
  if (after === -1) return { base: specifier, suffix: "" };
  return {
    base: specifier.slice(0, after + 1),
    suffix: specifier.slice(after + 1),
  };
}

/** A relative specifier for `target` (a path in the output) from `fromFile`'s folder. */
function relativeSpecifier(fromFile: string, target: string): string {
  const path = posix.relative(posix.dirname(fromFile), target);
  return path.startsWith("../") ? path : `./${path}`;
}

/** The import attributes written in `with { … }`. */
function attributesOf(nodes: ImportAttribute[]): Map<string, string> {
  let attributes = new Map<string, string>();
  for (const node of nodes) {
    const key = node.key.type === "Identifier" ? node.key.name : node.key.value;
    if (typeof node.value.value === "string")
      attributes.set(key, node.value.value);
  }
  return attributes;
}

/** `import(x, { with: { … } })`'s attributes. */
function dynamicAttributesOf(options: Expression | null): Map<string, string> {
  if (options?.type !== "ObjectExpression") return new Map();
  for (const property of options.properties) {
    if (
      property.type !== "Property" ||
      property.value.type !== "ObjectExpression"
    )
      continue;
    const key =
      property.key.type === "Identifier"
        ? property.key.name
        : literalString(property.key);
    if (key !== "with") continue;
    let attributes = new Map<string, string>();
    for (const inner of property.value.properties) {
      if (inner.type !== "Property") continue;
      const innerKey =
        inner.key.type === "Identifier"
          ? inner.key.name
          : literalString(inner.key);
      const value = literalString(inner.value);
      if (
        innerKey !== undefined &&
        value !== undefined &&
        inner.value.type === "Literal"
      )
        attributes.set(innerKey, value);
    }
    return attributes;
  }
  return new Map();
}

/** A source map as a loader writes it: what @jridgewell/remapping accepts, with the optional parts filled in. */
const inlineMapSchema = v.object({
  version: v.literal(3),
  mappings: v.string(),
  sources: v.array(v.nullable(v.string())),
  names: v.optional(v.array(v.string()), []),
  file: v.optional(v.nullable(v.string())),
  sourceRoot: v.optional(v.string()),
  sourcesContent: v.optional(v.array(v.nullable(v.string()))),
  ignoreList: v.optional(v.array(v.number())),
});

type InlineMap = v.InferOutput<typeof inlineMapSchema>;

/** A loader's inline source map at the end of its source: cut off, parsed and checked. */
function takeInlineMap(
  source: string,
  path: string,
): { source: string; map: InlineMap | null } {
  const match = source.match(
    /\n?\/\/# sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]+)\s*$/,
  );
  if (match === null) return { source, map: null };
  const [, base64 = ""] = match;
  const invalid = (details: string, options?: ErrorOptions) =>
    new Error(
      `${path}: the loader's inline source map is not valid: ${details}`,
      options,
    );
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(Uint8Array.fromBase64(base64)));
  } catch (error) {
    throw invalid(error instanceof Error ? error.message : String(error), {
      cause: error,
    });
  }
  const result = v.safeParse(inlineMapSchema, json);
  if (!result.success) throw invalid(v.summarize(result.issues));
  return { source: source.slice(0, match.index) + "\n", map: result.output };
}

/** Where a node sits in the code: the only part of it the references use. */
type Span = { start: number; end: number };

type Reference =
  | {
      kind: "import";
      specifier: string;
      attributes: Map<string, string>;
      node: Span;
      attributesRange: [number, number] | null;
      dynamic: boolean;
    }
  | { kind: "resolve"; specifier: string; node: Span }
  | { kind: "url"; specifier: string; node: Span; worker: boolean };

/**
 * What `item` is as Node would run it: its format and source, and whether a
 * loader changed it. Null for a file a loader answers as data (json, wasm),
 * which is copied as it is.
 */
async function loadItem(
  item: Item & { kind: "code" | "module" },
  context: CompileContext,
): Promise<{
  typescript: boolean;
  source: string;
  fromLoader: boolean;
} | null> {
  let format: string | undefined;
  let source: string;
  let fromLoader: boolean;
  if (item.kind === "code") {
    if (isCommonJsFile(item.path)) {
      throw new Error(
        `${item.path}: CommonJS is not supported: the build writes ESM only. Use .js, .mjs, .ts or .mts with import and export`,
      );
    }
    const loaded = await context.loading.load(item.path, new Map());
    if (!loaded.ok) {
      const code = loaded.code ? ` (${loaded.code})` : "";
      throw new Error(
        `${item.path}: ${loaded.error}${code}. Node cannot run it as it is: a loader can (see "Loaders" in dral-build's README)`,
      );
    }
    ({ format, source, fromLoader } = loaded);
  } else {
    const loaded = await context.loading.loaderModule(
      item.path,
      item.attributes,
    );
    if (loaded === null)
      throw new Error(`${item.path}: no loader makes a module of it any more`);
    ({ format, source } = loaded);
    fromLoader = true;
  }

  if (format === "json" || format === "wasm") return null;
  if (format === "commonjs" || format === "commonjs-typescript") {
    throw new Error(
      `${item.path}: loaded as CommonJS (format "${format}"), which the build does not support: it writes ESM only`,
    );
  }
  if (format !== "module" && format !== "module-typescript") {
    throw new Error(
      `${item.path}: loaded as format "${format}", which the build cannot write as code`,
    );
  }
  return { typescript: format === "module-typescript", source, fromLoader };
}

/** The names a binding pattern (`x`, `{ a, b: [c] }`, `...rest`, `x = 1`) declares. */
function boundNames(pattern: Node | null): string[] {
  if (pattern === null) return [];
  switch (pattern.type) {
    case "Identifier":
      return [pattern.name];
    case "ObjectPattern":
      return pattern.properties.flatMap((property) =>
        boundNames(property.type === "RestElement" ? property : property.value),
      );
    case "ArrayPattern":
      return pattern.elements.flatMap((element) => boundNames(element));
    case "AssignmentPattern":
      return boundNames(pattern.left);
    case "RestElement":
      return boundNames(pattern.argument);
    default:
      return [];
  }
}

/** Whether `import { URL } from "node:url"` is how this import binds URL: the global one. */
function isGlobalUrlImport(node: ImportDeclaration): boolean {
  return (
    (node.source.value === "node:url" || node.source.value === "url") &&
    node.specifiers.every(
      (specifier) =>
        specifier.local.name !== "URL" ||
        (specifier.type === "ImportSpecifier" &&
          specifier.imported.type === "Identifier" &&
          specifier.imported.name === "URL"),
    )
  );
}

function staticImport(
  node: ImportDeclaration | ExportNamedDeclaration | ExportAllDeclaration,
): Reference | null {
  if (node.source === null) return null;
  return {
    kind: "import",
    specifier: node.source.value,
    attributes: attributesOf(node.attributes),
    node: node.source,
    attributesRange: node.attributes?.length
      ? [node.source.end, node.end]
      : null,
    dynamic: false,
  };
}

/**
 * Every module the code names with a literal: imports and re-exports,
 * `import()`, `import.meta.resolve()`, and `new URL(…, import.meta.url)`
 * (a worker's when passed straight to `new Worker` / `new SharedWorker`).
 * Computed paths and require() are not followed.
 */
function findReferences(
  code: string,
  filename: string,
  path: string,
): Reference[] {
  const parsed = parseSync(filename, code, {
    lang: "js",
    sourceType: "module",
  });
  if (parsed.errors.length > 0) {
    throw new Error(
      `${path}: not JavaScript after stripping types, so the build cannot find its imports: ${parsed.errors.map((error) => error.message).join("; ")}. A loader can compile it`,
    );
  }

  let references: Reference[] = [];
  let workerUrls = new Set<NewExpression>();
  // Anything in the module that declares a URL of its own, by where it starts
  let urlDeclarations: number[] = [];
  const pushImport = (reference: Reference | null) => {
    if (reference !== null) references.push(reference);
  };
  const declares = (names: string[], at: number) => {
    if (names.includes("URL")) urlDeclarations.push(at);
  };
  const declaresFunction = (node: {
    start: number;
    id: { name: string } | null;
    params: Node[];
  }) => {
    declares(node.id === null ? [] : [node.id.name], node.start);
    declares(node.params.flatMap(boundNames), node.start);
  };

  new Visitor({
    ImportDeclaration(node) {
      pushImport(staticImport(node));
      if (!isGlobalUrlImport(node)) {
        declares(
          node.specifiers.map((specifier) => specifier.local.name),
          node.start,
        );
      }
    },
    VariableDeclarator: (node) => declares(boundNames(node.id), node.start),
    FunctionDeclaration: declaresFunction,
    FunctionExpression: declaresFunction,
    ArrowFunctionExpression: (node) =>
      declares(node.params.flatMap(boundNames), node.start),
    ClassDeclaration: (node) =>
      declares(node.id === null ? [] : [node.id.name], node.start),
    ClassExpression: (node) =>
      declares(node.id === null ? [] : [node.id.name], node.start),
    CatchClause: (node) => declares(boundNames(node.param), node.start),
    ExportNamedDeclaration: (node) => pushImport(staticImport(node)),
    ExportAllDeclaration: (node) => pushImport(staticImport(node)),
    ImportExpression(node) {
      const specifier = literalString(node.source);
      if (specifier === undefined) return;
      references.push({
        kind: "import",
        specifier,
        attributes: dynamicAttributesOf(node.options),
        node: node.source,
        attributesRange: node.options
          ? [node.source.end, node.options.end]
          : null,
        dynamic: true,
      });
    },
    CallExpression(node) {
      const callee = node.callee;
      if (
        callee.type !== "MemberExpression" ||
        callee.computed ||
        callee.property.name !== "resolve" ||
        !isImportMeta(callee.object)
      )
        return;
      const first = node.arguments[0];
      if (first == null || first.type === "SpreadElement") return;
      const specifier = literalString(first);
      if (specifier !== undefined)
        references.push({ kind: "resolve", specifier, node: first });
    },
    NewExpression(node) {
      const callee = node.callee;
      const name =
        callee.type === "Identifier"
          ? callee.name
          : callee.type === "MemberExpression" &&
              !callee.computed &&
              callee.property.type === "Identifier"
            ? callee.property.name
            : null;
      if (
        (name === "Worker" || name === "SharedWorker") &&
        node.arguments[0]?.type === "NewExpression"
      ) {
        workerUrls.add(node.arguments[0]);
      }
      if (callee.type !== "Identifier" || callee.name !== "URL") return;
      const [first, second] = node.arguments;
      if (
        first === undefined ||
        second === undefined ||
        second.type !== "MemberExpression" ||
        second.computed ||
        second.property.name !== "url" ||
        !isImportMeta(second.object)
      )
        return;
      const specifier = literalString(first);
      if (specifier === undefined) return;
      if (
        !isRelativeSpecifier(specifier) &&
        specifier !== "." &&
        specifier !== ".."
      )
        return;
      // The new Worker(…) around it was visited first, so workerUrls has it
      references.push({
        kind: "url",
        specifier,
        node: first,
        worker: workerUrls.has(node),
      });
    },
  }).visit(parsed.program);

  const firstUrl = references.find((reference) => reference.kind === "url");
  const urlDeclaration = urlDeclarations[0];
  if (firstUrl !== undefined && urlDeclaration !== undefined) {
    const line = code.slice(0, urlDeclaration).split("\n").length;
    throw new Error(
      `${path}: declares a URL of its own (line ${line}), so the build cannot tell whether new URL("${firstUrl.specifier}", import.meta.url) is the global URL. Rename it (import { URL } from "node:url" is fine)`,
    );
  }
  return references;
}

/**
 * Write an item to the output. Returns the items its code references
 * (imports, import.meta.resolve, new URL), for the build to write next.
 */
export async function compileItem(
  item: Item,
  context: CompileContext,
): Promise<Item[]> {
  const { packageDir, outDir } = context;
  const output = outputOf(item);
  await mkdir(dirname(join(outDir, output)), { recursive: true });

  const loaded = item.kind === "asset" ? null : await loadItem(item, context);
  if (loaded === null) {
    await copyFile(join(packageDir, item.path), join(outDir, output));
    return [];
  }

  const inline = loaded.fromLoader
    ? takeInlineMap(loaded.source, item.path)
    : { source: loaded.source, map: null };
  const original = inline.source;

  let code = original;
  if (loaded.typescript) {
    try {
      // Types become spaces: every other character keeps its line and column
      code = stripTypes(original);
    } catch (error) {
      if (!(error instanceof TypeScriptSyntaxError)) throw error;
      throw new Error(
        `${item.path}: ${error.message} (${error.code}). Node only strips types: a loader can compile this`,
        { cause: error },
      );
    }
  }

  let s = new MagicString(code);
  if (context.binFiles.has(item.path) && !code.startsWith("#!")) {
    s.prepend("#!/usr/bin/env node\n");
  }

  /**
   * Replace a string literal's text. Only what follows the part `from` and
   * `to` share is edited, so the quotes and that part keep their source map
   * positions. A literal with escapes in it is replaced whole: its raw text
   * and its value do not line up character by character.
   */
  const rewriteLiteral = (node: Span, from: string, to: string) => {
    if (from === to) return;
    if (code.slice(node.start + 1, node.end - 1) !== from) {
      s.overwrite(node.start, node.end, JSON.stringify(to));
      return;
    }
    let common = 0;
    while (
      common < from.length &&
      common < to.length &&
      from[common] === to[common]
    )
      common++;
    const end = node.end - 1;
    const removedFrom = end - (from.length - common);
    const added = to.slice(common);
    if (removedFrom === end) {
      s.appendLeft(end, added);
    } else if (added === "") {
      s.remove(removedFrom, end);
    } else {
      s.overwrite(removedFrom, end, added);
    }
  };

  let reached: Item[] = [];
  for (const reference of findReferences(code, output, item.path)) {
    if (reference.kind === "url") {
      const { specifier } = reference;
      const target = posix.normalize(
        posix.join(posix.dirname(item.path), specifier),
      );
      const where = `${item.path}: new URL("${specifier}", import.meta.url) points at ${target}`;
      const isFolderReference =
        specifier === "." || specifier === ".." || specifier.endsWith("/");
      if ((target === ".." || target.startsWith("../")) && !isFolderReference) {
        throw new Error(`${where}, which is outside the package`);
      }
      let isDirectory: boolean;
      try {
        isDirectory = (await stat(join(packageDir, target))).isDirectory();
      } catch {
        throw new Error(`${where}, which does not exist`);
      }
      if (isDirectory) continue;
      if (reference.worker && isCodeFile(target)) {
        reached.push({ kind: "code", path: target });
        rewriteLiteral(
          reference.node,
          specifier,
          relativeSpecifier(item.path, outputNameFor(target)),
        );
      } else if (isCodeFile(target)) {
        throw new Error(
          `${where}, which the build compiles: a plain new URL gets the file as it is. To run it as a worker, pass the new URL straight to new Worker(…) or new SharedWorker(…)`,
        );
      } else {
        reached.push({ kind: "asset", path: target });
      }
      continue;
    }

    const { specifier } = reference;
    const attributes =
      reference.kind === "import"
        ? reference.attributes
        : new Map<string, string>();
    const what =
      reference.kind === "import"
        ? `import "${specifier}"`
        : `import.meta.resolve("${specifier}")`;

    if (!isRelativeSpecifier(specifier) && !specifier.startsWith("#")) {
      if (
        specifier.startsWith("/") ||
        (/^[a-z][a-z0-9+.-]*:/i.test(specifier) &&
          !specifier.startsWith("node:"))
      )
        continue;
      const mapped = context.mapSpecifier(specifier, item.path);
      if (mapped !== undefined)
        s.overwrite(
          reference.node.start,
          reference.node.end,
          JSON.stringify(mapped),
        );
      continue;
    }

    if (specifier.startsWith("#")) {
      // "imports" stays in package.json, so only the extension changes
      for (const target of resolveSpecifier(
        specifier,
        item.path,
        context.packageJson,
      )) {
        await checkReachedFile(
          packageDir,
          target,
          `${item.path}: ${what} points at`,
        );
        reached.push(
          isCodeFile(target)
            ? { kind: "code", path: target }
            : { kind: "asset", path: target },
        );
      }
      const { base, suffix } = splitSuffix(specifier);
      rewriteLiteral(reference.node, specifier, outputNameFor(base) + suffix);
      continue;
    }

    const { base, suffix } = splitSuffix(specifier);
    let target = posix.normalize(posix.join(posix.dirname(item.path), base));
    let redirected = false;
    let resolvedAttributes = attributes;
    if (context.loading.hasLoaders) {
      const resolved = await context.loading.resolve(
        specifier,
        item.path,
        attributes,
      );
      resolvedAttributes = resolved.attributes;
      if (resolved.target !== null && resolved.target !== target) {
        target = resolved.target;
        redirected = true;
      }
    }
    await checkReachedFile(
      packageDir,
      target,
      `${item.path}: ${what} points at`,
    );

    if (isCodeFile(target)) {
      reached.push({ kind: "code", path: target });
      const rewritten = redirected
        ? relativeSpecifier(item.path, outputNameFor(target))
        : outputNameFor(base);
      rewriteLiteral(reference.node, specifier, rewritten + suffix);
      continue;
    }

    const loaderModule = context.loading.hasLoaders
      ? await context.loading.loaderModule(target, resolvedAttributes)
      : null;
    if (loaderModule === null) {
      reached.push({ kind: "asset", path: target });
      if (redirected)
        rewriteLiteral(
          reference.node,
          specifier,
          relativeSpecifier(item.path, target) + suffix,
        );
      continue;
    }

    if (suffix !== "") {
      throw new Error(
        `${item.path}: ${what} has a query or fragment, on a file a loader makes a module of: not supported yet`,
      );
    }
    const type = resolvedAttributes.get("type");
    const moduleOutput = `${target}${type ? `.${type}` : ""}.js`;
    reached.push({
      kind: "module",
      path: target,
      attributes: resolvedAttributes,
      output: moduleOutput,
    });
    rewriteLiteral(
      reference.node,
      specifier,
      relativeSpecifier(item.path, moduleOutput),
    );
    // Node refuses `type: "text"` and the like on a .js module
    if (reference.kind === "import" && reference.attributesRange !== null) {
      const [from, to] = reference.attributesRange;
      if (reference.dynamic) {
        s.remove(from, to);
      } else {
        const close = code.slice(from, to).lastIndexOf("}");
        if (close !== -1) s.remove(from, from + close + 1);
      }
    }
  }

  await writeWithSourceMap(s, {
    item,
    output,
    original,
    inlineMap: inline.map,
    packageDir,
    outDir,
  });
  return reached;
}

/**
 * Write the edited code and its source map, linked from the code's last
 * line. The map is magic-string's (stripping keeps every position), composed
 * with the loader's own map when there is one.
 */
async function writeWithSourceMap(
  s: MagicString,
  options: {
    item: Item;
    output: string;
    original: string;
    inlineMap: InlineMap | null;
    packageDir: string;
    outDir: string;
  },
): Promise<void> {
  const { item, output, original, inlineMap, packageDir, outDir } = options;
  const edited = s.toString();
  const finalCode = `${edited.endsWith("\n") ? edited : `${edited}\n`}//# sourceMappingURL=${encodeURIComponent(posix.basename(output))}.map\n`;
  await writeFile(join(outDir, output), finalCode, "utf-8");

  const sourceName = posix.relative(posix.dirname(output), item.path);
  const generated = s.generateMap({
    source: sourceName,
    file: posix.basename(output),
    hires: "boundary",
    includeContent: false,
  });
  // The map's bytes are part of the output: keys in this order
  const editsMap = {
    version: 3 as const,
    file: generated.file,
    sources: generated.sources,
    names: generated.names,
    mappings: generated.mappings,
    sourcesContent: [original],
  };
  let written: object = editsMap;
  if (inlineMap !== null) {
    const composed = remapping([editsMap, inlineMap], () => null);
    written = {
      version: composed.version,
      file: posix.basename(output),
      mappings: composed.mappings,
      names: composed.names,
      ignoreList: composed.ignoreList,
      sourceRoot: composed.sourceRoot,
      // A loader's sources may be absolute paths or file: URLs: made relative to the output file
      sources: composed.sources.map((mapSource) => {
        if (mapSource === null) return mapSource;
        const path = mapSource.startsWith("file:")
          ? fileURLToPath(mapSource)
          : isAbsolute(mapSource)
            ? mapSource
            : null;
        if (path === null) return mapSource;
        const inPackage = relative(packageDir, path).split(sep).join(posix.sep);
        return posix.relative(posix.dirname(output), inPackage);
      }),
      sourcesContent: composed.sourcesContent,
    };
  }
  await writeFile(
    join(outDir, output) + ".map",
    JSON.stringify(written),
    "utf-8",
  );
}
