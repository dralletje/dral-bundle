/**
 * TypeScript to JavaScript the way Node runs it: types stripped, as Node's
 * own type stripping does (`module.stripTypeScriptTypes` in strip mode).
 * Every type annotation, type declaration, type-only import and TypeScript
 * modifier becomes spaces, so every other character keeps its line and
 * column and no source map is needed.
 *
 * TypeScript that needs compiling, not stripping, throws with Node's message
 * and code: enum, namespaces with values, parameter properties, `<T>x`
 * casts, `import x = …` and `export = …`.
 *
 * Node's own function is experimental (and warns once per process); this
 * one is built on oxc-parser.
 */

import { parseSync, visitorKeys } from "oxc-parser";
import type {
  ArrowFunctionExpression,
  Class,
  ClassElement,
  ExportSpecifier,
  ImportDeclarationSpecifier,
  Node,
  ParamPattern,
  TSAsExpression,
  TSModuleDeclaration,
  TSSatisfiesExpression,
} from "oxc-parser";

export type TypeScriptSyntaxErrorCode =
  | "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX"
  | "ERR_INVALID_TYPESCRIPT_SYNTAX";

/** TypeScript that does not parse, or that Node cannot run by stripping types. */
export class TypeScriptSyntaxError extends Error {
  readonly code: TypeScriptSyntaxErrorCode;
  /** Where in the code the syntax starts (a UTF-16 offset). */
  readonly start: number;

  constructor(code: TypeScriptSyntaxErrorCode, message: string, start: number) {
    super(message);
    this.name = "TypeScriptSyntaxError";
    this.code = code;
    this.start = start;
  }
}

/** Node's messages for what strip mode refuses. */
const UNSUPPORTED = {
  enum: "TypeScript enum is not supported in strip-only mode",
  namespace:
    "TypeScript namespace declaration is not supported in strip-only mode",
  moduleKeyword: "`module` keyword is not supported. Use `namespace` instead.",
  parameterProperty:
    "TypeScript parameter property is not supported in strip-only mode",
  importEquals:
    "TypeScript import equals declaration is not supported in strip-only mode",
  exportAssignment:
    "TypeScript export assignment is not supported in strip-only mode",
  typeAssertion:
    "The angle-bracket syntax for type assertions, `<T>expr`, is not supported in type strip mode. Instead, use the 'as' syntax: `expr as T`.",
};

/** Class member modifiers that only exist in TypeScript. */
const TYPESCRIPT_MODIFIERS = new Set([
  "public",
  "private",
  "protected",
  "readonly",
  "override",
  "declare",
  "abstract",
]);

/** Fields that hold type syntax, blanked as a whole wherever they appear. */
const TYPE_FIELDS = new Set([
  "typeAnnotation",
  "returnType",
  "typeParameters",
  "typeArguments",
  "superTypeArguments",
  "implements",
]);

function isNode(value: unknown): value is Node {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string" &&
    "start" in value
  );
}

function isLineBreak(character: string | undefined): boolean {
  return (
    character === "\n" ||
    character === "\r" ||
    character === "\u2028" ||
    character === "\u2029"
  );
}

/**
 * The code with its types stripped: every character of type syntax replaced
 * by a space (line breaks and tabs stay), with a `;` where removing a
 * statement would join the code around it into one.
 *
 * Throws a TypeScriptSyntaxError for code that does not parse, and for
 * TypeScript that needs compiling (see the module comment).
 */
export function stripTypes(code: string): string {
  const parsed = parseSync("input.ts", code, {
    lang: "ts",
    sourceType: "module",
  });
  const firstError = parsed.errors[0];
  if (firstError !== undefined) {
    throw new TypeScriptSyntaxError(
      "ERR_INVALID_TYPESCRIPT_SYNTAX",
      parsed.errors.map((error) => error.message).join("; "),
      firstError.labels[0]?.start ?? 0,
    );
  }

  // One entry per UTF-16 code unit, so offsets from the parser index it
  let output = code.split("");
  let inComment = new Uint8Array(code.length);
  for (const comment of parsed.comments)
    inComment.fill(1, comment.start, comment.end);

  const isTrivia = (index: number): boolean =>
    inComment[index] === 1 || /\s/.test(output[index] ?? "");

  /** The first position at or after `from` that is not whitespace or a comment. */
  const skipTrivia = (from: number): number => {
    let index = from;
    while (index < code.length && isTrivia(index)) index++;
    return index;
  };

  /** The last position before `before` that is not whitespace or a comment (-1 for none). */
  const skipTriviaBack = (before: number): number => {
    let index = before - 1;
    while (index >= 0 && isTrivia(index)) index--;
    return index;
  };

  const hasLineBreak = (from: number, to: number): boolean => {
    for (let index = from; index < to; index++)
      if (isLineBreak(code[index])) return true;
    return false;
  };

  /** Spaces in place of [start, end); line breaks and tabs stay. */
  const blank = (start: number, end: number): void => {
    for (let index = start; index < end; index++) {
      const character = output[index];
      if (!isLineBreak(character) && character !== "\t") output[index] = " ";
    }
  };

  const unsupported = (message: string, start: number): TypeScriptSyntaxError =>
    new TypeScriptSyntaxError(
      "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX",
      message,
      start,
    );

  /** After a node: the position just past a `,` that follows it, or its end. */
  const throughComma = (end: number): number => {
    const next = skipTrivia(end);
    return code[next] === "," ? next + 1 : end;
  };

  /**
   * Remove a statement or class member: blanked. With code before it that
   * did not end its statement, and code after it that would continue that
   * statement (`(`, `[`, a template, an operator), its first character
   * becomes `;`. (A declaration cannot be the body of an `if` or a loop, so
   * a statement removed is always in a list of them.)
   */
  const removeStatement = (node: Node): void => {
    blank(node.start, node.end);
    const next = code[skipTrivia(node.end)];
    if (next === undefined || !"([`+-/*".includes(next)) return;
    const previous = skipTriviaBack(node.start);
    if (previous === -1 || ";{}".includes(output[previous] ?? "")) return;
    output[node.start] = ";";
  };

  /** A namespace with anything but types in it: Node cannot strip that. */
  const isInstantiated = (node: TSModuleDeclaration): boolean =>
    node.body !== null &&
    node.body.body.some(
      (statement) =>
        statement.type !== "EmptyStatement" && !isTypeOnlyStatement(statement),
    );

  /** A statement that is all types: removed as a whole. */
  const isTypeOnlyStatement = (node: Node): boolean => {
    switch (node.type) {
      case "TSInterfaceDeclaration":
      case "TSTypeAliasDeclaration":
      case "TSDeclareFunction":
        return true;
      case "VariableDeclaration":
      case "ClassDeclaration":
      case "TSEnumDeclaration":
        return node.declare === true;
      case "TSModuleDeclaration":
        return (
          node.declare ||
          node.kind === "global" ||
          (node.kind === "namespace" && !isInstantiated(node))
        );
      case "ImportDeclaration":
      case "TSImportEqualsDeclaration":
        return node.importKind === "type";
      case "ExportNamedDeclaration":
        return (
          node.exportKind === "type" ||
          (node.declaration !== null && isTypeOnlyStatement(node.declaration))
        );
      case "ExportAllDeclaration":
        return node.exportKind === "type";
      case "ExportDefaultDeclaration":
        return (
          node.declaration.type === "TSInterfaceDeclaration" ||
          node.declaration.type === "TSDeclareFunction"
        );
      default:
        return false;
    }
  };

  /** A class member that is all types: an index signature, an overload, an abstract or `declare` member. */
  const isTypeOnlyMember = (member: ClassElement): boolean => {
    switch (member.type) {
      case "TSIndexSignature":
      case "TSAbstractMethodDefinition":
      case "TSAbstractPropertyDefinition":
      case "TSAbstractAccessorProperty":
        return true;
      case "MethodDefinition":
        return member.value.type === "TSEmptyBodyFunctionExpression";
      case "PropertyDefinition":
        return member.declare === true;
      default:
        return false;
    }
  };

  /** `{ type A, B }`: a type-only specifier blanked, with the comma after it (a trailing one too). */
  const removeTypeSpecifiers = (
    specifiers: (ImportDeclarationSpecifier | ExportSpecifier)[],
  ): void => {
    for (const specifier of specifiers) {
      const typeOnly =
        (specifier.type === "ImportSpecifier" &&
          specifier.importKind === "type") ||
        (specifier.type === "ExportSpecifier" &&
          specifier.exportKind === "type");
      if (typeOnly) blank(specifier.start, throughComma(specifier.end));
    }
  };

  /** `x as T`, `x satisfies T`: the keyword and the type. */
  const removeTypeOperator = (
    node: TSAsExpression | TSSatisfiesExpression,
  ): void => {
    const keyword = skipTrivia(node.expression.end);
    blank(keyword, node.end);
    // TypeScript ended the statement after the type; JavaScript would go on
    // into a `(`, `[` or template on the next line
    const next = skipTrivia(node.end);
    if ("([`".includes(code[next] ?? "_") && hasLineBreak(node.end, next))
      output[keyword] = ";";
  };

  /** `abstract class`, `implements A, B`. */
  const stripClass = (node: Class): void => {
    if (node.abstract === true) {
      const keyword = skipTrivia(node.decorators.at(-1)?.end ?? node.start);
      if (code.startsWith("abstract", keyword))
        blank(keyword, keyword + "abstract".length);
    }
    const first = node.implements?.[0];
    const last = node.implements?.at(-1);
    if (first !== undefined && last !== undefined) {
      const keywordEnd = skipTriviaBack(first.start) + 1;
      const keywordStart = keywordEnd - "implements".length;
      if (code.slice(keywordStart, keywordEnd) === "implements")
        blank(keywordStart, last.end);
    }
  };

  /** `private readonly x?: T`, `override m?()`: TypeScript's modifiers and the `?` or `!` after the name. */
  const stripMember = (member: ClassElement): void => {
    if (
      member.type !== "PropertyDefinition" &&
      member.type !== "MethodDefinition" &&
      member.type !== "AccessorProperty"
    )
      return;

    // The words between the decorators and the name (or the `[` of a computed name)
    const nameStart = member.computed
      ? skipTriviaBack(member.key.start)
      : member.key.start;
    let position = member.decorators.at(-1)?.end ?? member.start;
    let firstRemoved: number | null = null;
    let afterRemoved = position;
    while (true) {
      position = skipTrivia(position);
      if (position >= nameStart) break;
      const word = /^[A-Za-z_$][\w$]*/.exec(
        code.slice(position, nameStart),
      )?.[0];
      if (word === undefined) break;
      if (TYPESCRIPT_MODIFIERS.has(word)) {
        blank(position, position + word.length);
        firstRemoved ??= position;
        afterRemoved = position + word.length;
      }
      position += word.length;
    }
    // `private [key]` without `private` could continue the member before it
    if (
      firstRemoved !== null &&
      "[*".includes(code[skipTrivia(afterRemoved)] ?? "_")
    )
      output[firstRemoved] = ";";

    const optional = "optional" in member && member.optional === true;
    const definite = "definite" in member && member.definite === true;
    if (optional || definite) {
      let marker = skipTrivia(member.key.end);
      if (member.computed && code[marker] === "]")
        marker = skipTrivia(marker + 1);
      if (code[marker] === "?" || code[marker] === "!")
        blank(marker, marker + 1);
    }
  };

  /** `this: T` parameters and the `?` of optional parameters. */
  const stripParameters = (params: ParamPattern[]): void => {
    params.forEach((param, index) => {
      if (param.type === "TSParameterProperty")
        throw unsupported(UNSUPPORTED.parameterProperty, param.start);
      if (index === 0 && param.type === "Identifier" && param.name === "this") {
        blank(param.start, throughComma(param.end));
        return;
      }
      if (
        param.type === "Identifier" ||
        param.type === "ObjectPattern" ||
        param.type === "ArrayPattern"
      ) {
        const marker = skipTriviaBack(param.typeAnnotation?.start ?? param.end);
        if (code[marker] === "?") blank(marker, marker + 1);
      }
    });
  };

  /**
   * An arrow function's return type with a line break in it, or before it:
   * blanked, the `)` before `=>` can not be on another line, so it moves to
   * the end of the type.
   */
  const keepArrowOnLine = (node: ArrowFunctionExpression): void => {
    if (node.returnType == null) return;
    const close = skipTriviaBack(node.returnType.start);
    if (code[close] !== ")" || !hasLineBreak(close, node.returnType.end))
      return;
    output[close] = " ";
    output[node.returnType.end - 1] = ")";
  };

  const visitChildren = (node: Node): void => {
    for (const key of visitorKeys[node.type] ?? []) {
      if (TYPE_FIELDS.has(key)) continue;
      const value: unknown = Reflect.get(node, key);
      if (Array.isArray(value)) {
        for (const child of value) if (isNode(child)) visit(child);
      } else if (isNode(value)) {
        visit(value);
      }
    }
  };

  const visit = (node: Node): void => {
    if (isTypeOnlyStatement(node)) {
      removeStatement(node);
      return;
    }

    switch (node.type) {
      case "TSEnumDeclaration":
        throw unsupported(UNSUPPORTED.enum, node.start);
      case "TSModuleDeclaration":
        throw unsupported(
          node.kind === "module"
            ? UNSUPPORTED.moduleKeyword
            : UNSUPPORTED.namespace,
          node.start,
        );
      case "TSImportEqualsDeclaration":
        throw unsupported(UNSUPPORTED.importEquals, node.start);
      case "TSExportAssignment":
        throw unsupported(UNSUPPORTED.exportAssignment, node.start);
      case "TSTypeAssertion":
        throw unsupported(UNSUPPORTED.typeAssertion, node.start);
      case "TSParameterProperty":
        throw unsupported(UNSUPPORTED.parameterProperty, node.start);
      case "TSNamespaceExportDeclaration":
        // Only valid in a .d.ts; Node leaves it, and so does this
        return;

      case "TSAsExpression":
      case "TSSatisfiesExpression":
        visit(node.expression);
        removeTypeOperator(node);
        return;
      case "TSNonNullExpression":
        visit(node.expression);
        if (code[node.end - 1] === "!") blank(node.end - 1, node.end);
        return;

      case "ImportDeclaration":
        removeTypeSpecifiers(node.specifiers);
        return;
      case "ExportNamedDeclaration":
        removeTypeSpecifiers(node.specifiers);
        break;

      case "ClassDeclaration":
      case "ClassExpression":
        stripClass(node);
        break;
      case "ClassBody":
        for (const member of node.body) {
          if (isTypeOnlyMember(member)) {
            removeStatement(member);
          } else {
            stripMember(member);
            visit(member);
          }
        }
        return;

      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        stripParameters(node.params);
        break;

      case "VariableDeclarator":
        if (node.definite === true) {
          const marker = skipTriviaBack(
            node.id.typeAnnotation?.start ?? node.id.end,
          );
          if (code[marker] === "!") blank(marker, marker + 1);
        }
        break;
    }

    for (const key of TYPE_FIELDS) {
      if (key === "implements") continue;
      const value: unknown = Reflect.get(node, key);
      if (isNode(value)) blank(value.start, value.end);
    }
    if (node.type === "ArrowFunctionExpression") keepArrowOnLine(node);

    visitChildren(node);
  };

  for (const statement of parsed.program.body) visit(statement);
  return output.join("");
}
