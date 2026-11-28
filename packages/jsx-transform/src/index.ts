/**
 * Transform only the JSX in a .jsx or .tsx file into automatic-runtime calls
 * (`_jsx(…)`, `_jsxs(…)`, `_Fragment`), and leave everything else as it is,
 * TypeScript included: a .tsx stays TypeScript, for Node (or another loader)
 * to strip the types afterwards.
 *
 * oxc-parser finds the JSX; magic-string rewrites each element in place,
 * inner elements first, so expressions inside `{}` stay as source text.
 * Removed text keeps its newlines, so every line stays on its line.
 */

import { parseSync } from "oxc-parser";
import type {
  JSXAttribute,
  JSXAttributeItem,
  JSXAttributeName,
  JSXAttributeValue,
  JSXChild,
  JSXElement,
  JSXElementName,
  JSXFragment,
  JSXMemberExpressionObject,
  Node,
  StringLiteral,
} from "oxc-parser";
import MagicString from "magic-string";
import type { SourceMap } from "magic-string";
import { entities } from "./entities.ts";

export interface TransformOptions {
  /** Where `jsx-runtime` comes from (default "react"); a `@jsxImportSource` pragma wins. */
  importSource?: string;
}

export interface TransformResult {
  code: string;
  /** null when the file has no JSX (the code is returned as it was). */
  map: SourceMap | null;
}

export function transformJsx(code: string, filename: string, options: TransformOptions = {}): TransformResult {
  let importSource = options.importSource ?? "react";
  const lang = filename.endsWith(".tsx") ? "tsx" : "jsx";
  const parsed = parseSync(filename, code, { lang, sourceType: "module" });
  if (parsed.errors.length > 0) {
    throw new SyntaxError(`${filename}: ${parsed.errors.map((error) => error.message).join("; ")}`);
  }

  for (const comment of parsed.comments) {
    const [, source] = /@jsxImportSource\s+(\S+)/.exec(comment.value) ?? [];
    if (source !== undefined) importSource = source;
  }

  const s = new MagicString(code);
  const used = new Set<string>();
  const name = (runtimeName: string) => {
    used.add(runtimeName);
    return `_${runtimeName}`;
  };

  // Overwrite a range, keeping as many newlines as it had so later lines stay put
  const overwrite = (start: number, end: number, content: string) => {
    const lost = countNewlines(code.slice(start, end)) - countNewlines(content);
    s.overwrite(start, end, lost > 0 ? content + "\n".repeat(lost) : content);
  };

  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      const items: unknown[] = node;
      for (const child of items) visit(child);
      return;
    }
    if (node === null || typeof node !== "object") return;
    for (const [key, child] of Object.entries(node)) {
      if (key !== "parent") visit(child);
    }
    if (isNode(node) && (node.type === "JSXElement" || node.type === "JSXFragment")) rewrite(node);
  };

  // Children first: inner JSX is already rewritten when its parent is
  // handled, and the parent only touches ranges outside its children
  const rewrite = (node: JSXElement | JSXFragment) => {
    const opening = node.type === "JSXElement" ? node.openingElement : node.openingFragment;
    const attributes: JSXAttributeItem[] = node.type === "JSXElement" ? node.openingElement.attributes : [];

    // React's rule: a key after a spread cannot be pulled out, so the
    // element falls back to createElement
    let sawSpread = false;
    let keyAttribute: JSXAttribute | null = null;
    let keyValue: JSXAttributeValue | null = null;
    let classic = false;
    for (const attribute of attributes) {
      if (attribute.type === "JSXSpreadAttribute") {
        sawSpread = true;
      } else if (attributeName(attribute.name) === "key") {
        if (sawSpread) {
          classic = true;
        } else if (attribute.value !== null) {
          keyAttribute = attribute;
          keyValue = attribute.value;
        }
      }
    }
    if (classic) {
      keyAttribute = null;
      keyValue = null;
    }

    const children: JSXChild[] = [];
    for (const child of node.children) {
      if (child.type === "JSXText") {
        const text = cleanText(code.slice(child.start, child.end));
        if (text === null) {
          overwrite(child.start, child.end, "");
        } else {
          children.push(child);
          overwrite(child.start, child.end, JSON.stringify(text));
        }
      } else if (child.type === "JSXExpressionContainer") {
        if (child.expression.type === "JSXEmptyExpression") {
          overwrite(child.start, child.end, "");
        } else {
          children.push(child);
          overwrite(child.start, child.expression.start, "");
          overwrite(child.expression.end, child.end, "");
        }
      } else if (child.type === "JSXSpreadChild") {
        throw new SyntaxError(`${filename}: spread children are not supported in React`);
      } else {
        children.push(child);
      }
    }
    children.forEach((child, index) => {
      if (index > 0) s.appendRight(child.start, ", ");
    });

    const callee = classic ? name("createElement") : children.length > 1 ? name("jsxs") : name("jsx");

    // Opening: `<Tag<T> a="1" {...p} b>` becomes `_jsx(Tag<T>, {a: "1", ...p, b: true, `
    if (node.type === "JSXFragment") {
      overwrite(opening.start, opening.end, `${callee}(${name("Fragment")}, {`);
    } else {
      const element = node.openingElement;
      overwrite(opening.start, opening.start + 1, `${callee}(`);
      const tagName = element.name;
      const isString =
        tagName.type === "JSXNamespacedName" ||
        (tagName.type === "JSXIdentifier" && (/^[a-z]/.test(tagName.name) || tagName.name.includes("-")));
      if (isString) {
        // A string tag has no type arguments
        overwrite(tagName.start, tagName.end, `${JSON.stringify(attributeName(tagName))}, {`);
      } else {
        s.appendLeft(element.typeArguments ? element.typeArguments.end : tagName.end, ", {");
      }

      for (const attribute of attributes) {
        if (attribute.type === "JSXSpreadAttribute") {
          overwrite(attribute.start, attribute.argument.start, "...");
          overwrite(attribute.argument.end, attribute.end, "");
          s.appendLeft(attribute.end, ",");
          continue;
        }
        const key = attributeName(attribute.name);
        const keyText = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
        const value = attribute.value;
        if (attribute === keyAttribute && value !== null) {
          overwrite(attribute.start, value.start, "");
          if (value.type === "Literal") {
            overwrite(value.start, value.end, JSON.stringify(attributeString(value)));
          } else if (value.type === "JSXExpressionContainer") {
            overwrite(value.start, value.expression.start, "");
            overwrite(value.expression.end, value.end, "");
          }
          // Moved to the closing position below
          continue;
        }
        if (value === null) {
          overwrite(attribute.start, attribute.end, `${keyText}: true`);
        } else {
          overwrite(attribute.start, value.start, `${keyText}: `);
          if (value.type === "Literal") {
            overwrite(value.start, value.end, JSON.stringify(attributeString(value)));
          } else if (value.type === "JSXExpressionContainer") {
            overwrite(value.start, value.expression.start, "");
            overwrite(value.expression.end, value.end, "");
          }
          // A JSXElement or JSXFragment value is already rewritten
        }
        s.appendLeft(attribute.end, ",");
      }
    }

    const selfClosing = node.type === "JSXElement" && node.openingElement.selfClosing;
    // Where `/>` or `>` starts
    const gt = selfClosing ? opening.end - 2 : opening.end - 1;
    if (node.type === "JSXElement") {
      if (classic) {
        overwrite(gt, opening.end, selfClosing ? "})" : children.length > 0 ? "}, " : "}");
      } else if (selfClosing) {
        overwrite(gt, gt + 1, keyAttribute ? "}, " : "}");
        overwrite(gt + 1, opening.end, ")");
        if (keyValue) s.move(keyValue.start, keyValue.end, gt + 1);
      } else if (children.length === 0) {
        overwrite(gt, opening.end, "");
      } else {
        overwrite(gt, opening.end, children.length > 1 ? "children: [" : "children: ");
      }
    } else if (children.length > 0) {
      s.appendLeft(opening.end, children.length > 1 ? "children: [" : "children: ");
    }

    // Closing: `</Tag>` becomes `]}, key)` (or `)` for createElement)
    if (!selfClosing) {
      const closing = node.type === "JSXElement" ? node.closingElement : node.closingFragment;
      if (closing !== null) {
        let close = "";
        if (!classic) {
          close = children.length > 1 ? "]}" : "}";
          if (keyAttribute) close += ", ";
        }
        overwrite(closing.start, closing.end - 1, close);
        overwrite(closing.end - 1, closing.end, ")");
        if (keyValue) s.move(keyValue.start, keyValue.end, closing.end - 1);
      }
    }
  };

  visit(parsed.program);
  if (used.size === 0) return { code, map: null };

  // One import, on the first line after any hashbang and directives, without a newline
  const runtime = ["jsx", "jsxs", "Fragment"].filter((runtimeName) => used.has(runtimeName));
  let header = "";
  if (runtime.length > 0) {
    header += `import { ${runtime.map((runtimeName) => `${runtimeName} as _${runtimeName}`).join(", ")} } from ${JSON.stringify(`${importSource}/jsx-runtime`)}; `;
  }
  if (used.has("createElement")) {
    header += `import { createElement as _createElement } from ${JSON.stringify(importSource)}; `;
  }
  let at = code.startsWith("#!") ? code.indexOf("\n") + 1 : 0;
  for (const statement of parsed.program.body) {
    if (statement.type === "ExpressionStatement" && statement.directive) at = statement.end;
    else break;
  }
  if (at > 0 && code[at - 1] !== "\n") header = " " + header;
  s.appendRight(at, header);

  return {
    code: s.toString(),
    map: s.generateMap({ source: filename, includeContent: true, hires: "boundary" }),
  };
}

function countNewlines(text: string): number {
  let count = 0;
  for (const character of text) if (character === "\n") count++;
  return count;
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";
}

function attributeName(node: JSXAttributeName | JSXElementName | JSXMemberExpressionObject): string {
  if (node.type === "JSXNamespacedName") return `${node.namespace.name}:${node.name.name}`;
  if (node.type === "JSXMemberExpression") return `${attributeName(node.object)}.${node.property.name}`;
  return node.name;
}

function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([A-Za-z][A-Za-z0-9]*));/g,
    (all, hex?: string, decimal?: string, named?: string) => {
      if (hex !== undefined) return String.fromCodePoint(parseInt(hex, 16));
      if (decimal !== undefined) return String.fromCodePoint(parseInt(decimal, 10));
      return (named !== undefined && Object.hasOwn(entities, named) ? entities[named] : undefined) ?? all;
    },
  );
}

/** An attribute string: no escapes, entities decoded (the quotes cut off the raw text). */
function attributeString(literal: StringLiteral): string {
  return literal.raw === null ? literal.value : decodeEntities(literal.raw.slice(1, -1));
}

/**
 * React's JSX text rule (Babel's cleanJSXElementLiteralChild): lines are
 * trimmed, lines that are only whitespace go away, the rest are joined with
 * one space. Tabs inside a line are kept, as esbuild keeps them.
 */
function cleanText(raw: string): string | null {
  const lines = raw.split(/\r\n|\n|\r/);
  let lastNonEmpty = 0;
  lines.forEach((line, index) => {
    if (/[^ \t]/.test(line)) lastNonEmpty = index;
  });
  let out = "";
  lines.forEach((line, index) => {
    let trimmed = line;
    if (index !== 0) trimmed = trimmed.replace(/^[ \t]+/, "");
    if (index !== lines.length - 1) trimmed = trimmed.replace(/[ \t]+$/, "");
    if (trimmed) {
      if (index !== lastNonEmpty) trimmed += " ";
      out += trimmed;
    }
  });
  return out === "" ? null : decodeEntities(out);
}
