import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripTypes, TypeScriptSyntaxError } from "strip-types";

/** What Node's own (experimental) type stripping makes of the code: the output, or the error code and message. */
function node(code: string): string | { code: string; message: string } {
  try {
    return stripTypeScriptTypes(code, { mode: "strip" });
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !("code" in error) ||
      typeof error.code !== "string"
    )
      throw error;
    return { code: error.code, message: error.message };
  }
}

function ours(code: string): string | { code: string; message: string } {
  try {
    return stripTypes(code);
  } catch (error) {
    if (!(error instanceof TypeScriptSyntaxError)) throw error;
    return { code: error.code, message: error.message };
  }
}

/** Code that strips the same as with Node, character for character. */
const SAME_AS_NODE = [
  // Annotations, generics, assertions
  "let x: number = 1; const f = (a: string, b?: number): void => {};",
  "function f<T, U extends T = T>(this: Foo, a: T, ...rest: U[]): asserts a is T {}",
  "function f(this: Foo) {}",
  "function f(this: T,\n a) {}",
  "function f(a?: number, { b }: { b: 1 } = {}, ...rest: string[]) {}",
  "function f(x: unknown): x is string { return true }",
  "let [a, b]: [number, string] = t; let { c }: { c: 1 } = o;",
  "let x!: number; let y = z!; let v = obj?.a!.b; x = (y)!;",
  "x satisfies T; y as const; (z as any).b; let w = y as unknown as string;",
  "for (const x of y as T[]) {}",
  "f<string>(x); new C<number>(); const g = f<string>; let h = a < b > (c);",
  "const f = <T,>(x: T) => x; export default <T>(x: T) => x; async <T>(x: T) => x;",
  "let f = function <T>(x: T): T { return x }",
  "const o = { m<T>(x: T): void {}, get g(): number { return 1 } }",
  "try {} catch (e: unknown) {}",
  "let x:\tnumber = 1",
  "let x:\r\n number = 1",
  // Type declarations
  "interface I { a: number }\ntype T<U> = U extends string ? 'a' : 'b';\nlet x = 1",
  "declare const x: number;\ndeclare function f(): void;\ndeclare class C {}\ndeclare let y;\ndeclare enum E { A }",
  "declare module 'm' {}\ndeclare global { interface X {} }\ndeclare namespace N { const x: 1 }\ndeclare module 'x';",
  "namespace N {}\nnamespace N { export type T = 1; interface I {} }\nnamespace A.B.C {}",
  "function f(a: string): void\nfunction f(a) {}",
  "export function f(a: string): void;\nexport function f(a) {}",
  "export default function f(a: string): void;\nexport default function f(a) {}",
  "export interface I {}\nexport type T = 1;\nexport declare const x: number;\nexport default interface J {}",
  "type A = 1 /* comment */\nlet x = 1",
  "{ interface I {} }\n(c)",
  "interface I {}\n(c)",
  "let a = b;\ninterface I {}\n(c)",
  "let a = b\ninterface I {}\nc",
  "let a = b\ninterface I {}\n(c)",
  "let a = b\ntype T = 1\n[c]",
  "let a = b\ninterface I {}\n`c`",
  "let a = b\ninterface I {}\n+c",
  "let a = b\ninterface I {}\n/c/",
  "let a = b\ninterface I {}\n// x\n(c)",
  "let a = b\ndeclare const x: 1\n(c)",
  "let a = b\nexport type T = 1\n(c)",
  "let a = b\nimport type T from 't'\n(c)",
  "let a = b\nfunction f(): void\n(c)",
  "let a = b as T\n(c)",
  "let a = b!\n(c)",
  "x = y satisfies\n T",
  // Imports and exports
  "import { type A, B, type C } from 'a';\nimport { type D } from 'd';\nimport type E from 'e';\nimport type * as ns from 'g';",
  "import { a, type B, } from 'b';\nimport {\n  c,\n  type D,\n} from 'd';",
  "export { type A, B };\nexport type { A } from 'a';\nexport type * from 'b';\nexport type * as ns from 'c';",
  "let a = b\nexport { type A }\n(c)",
  // Classes
  "class A<in out T> extends B<T> implements C, D { private readonly x?: number = 1; declare y: string; z!: T; m<U>(this: A<T>, b: U): void {} }",
  "abstract class A { abstract m(): void; abstract x: number; [k: string]: any; m2(): void; m2() {} }",
  "abstract class A {}\nexport abstract class B {}\nexport default abstract class C {}",
  "class A implements B {}\nclass C extends D<E> implements F<G> {}",
  "class A extends B { public static override readonly x = 1 }",
  "class A { /* c */ private /* d */ x = 1 }",
  "class A { private ['x']?: number; protected 1!: number }",
  "class A { private get x(): number { return 1 } }",
  "class A { static { let x: number } }",
  "class A { private\nx = 1 }",
  "class A { declare readonly x: number }",
  "class A { constructor(@dec x: number) {} }",
  "class A { m(): void\n[k]() {} }",
  "class A { @d private m() {} }",
  // Arrow functions whose return type has a line break
  "const f = (a)\n: number => a;",
  "const f = (a): \nnumber => a;",
  "const f = (a)\n: number =>\n a;",
  "const f = (a: number\n)\n: number => a;",
  "const f = async (a)\n: Promise<void> => a;",
  "const f = <T>(a)\n: T => a;",
  "const f = (a)\n/* c */: number => a;",
  "const f = async (x): Promise<void> => {}",
  // Not TypeScript at all
  "export const x = 1;\nimport('./y.js');\nnew URL('./z', import.meta.url);",
  // Refused
  "enum E { A }",
  "let x = 1; const enum E { A }",
  "namespace N { export const x = 1 }",
  "module M {}",
  "class A { constructor(private x: number) {} }",
  "class A { constructor(readonly x) {} }",
  "let y = <string>x;",
  "import x = require('x');",
  "import x = N.y;",
  "export = x;",
];

/** Where this module differs from Node on purpose: a `;` Node leaves out, so the code keeps its meaning, and plain spaces. */
const SAFER_THAN_NODE: [code: string, expected: string][] = [
  // Node would join `x = 1` with `[k]() {}` into `x = 1[k]()`
  [
    "class A { x = 1\ndeclare y: 1\n[k]() {} }",
    "class A { x = 1\n;           \n[k]() {} }",
  ],
  [
    "class A { x = 1\ndeclare y: 1\n*g() {} }",
    "class A { x = 1\n;           \n*g() {} }",
  ],
  // Node would make `b (c)` a call
  ["let a = b\ninterface I {}  (c)", "let a = b\n;               (c)"],
  // Node writes other characters than spaces for some non-ASCII ones
  ['let x: "héllo" = "héllo"', 'let x          = "héllo"'],
];

describe("stripTypes", () => {
  for (const code of SAME_AS_NODE) {
    it(`strips as Node does: ${JSON.stringify(code)}`, () => {
      assert.deepEqual(ours(code), node(code));
    });
  }

  for (const [code, expected] of SAFER_THAN_NODE) {
    it(`keeps statements apart: ${JSON.stringify(code)}`, () => {
      assert.equal(stripTypes(code), expected);
    });
  }

  it("keeps every character's position", () => {
    const code =
      "const greet = (name: string): string => `hi ${name as string}`;\nexport { greet };\n";
    const stripped = stripTypes(code);
    assert.equal(stripped.length, code.length);
    assert.equal(stripped.indexOf("export"), code.indexOf("export"));
  });

  it("throws ERR_INVALID_TYPESCRIPT_SYNTAX for code that does not parse", () => {
    assert.throws(() => stripTypes("let x: = 1"), {
      name: "TypeScriptSyntaxError",
      code: "ERR_INVALID_TYPESCRIPT_SYNTAX",
    });
  });

  it("says where refused syntax starts", () => {
    assert.throws(() => stripTypes("let x = 1;\nenum E { A }"), {
      code: "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX",
      start: 11,
    });
  });
});

describe("stripTypes on this repository's TypeScript", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const files = globSync("**/*.{ts,mts}", {
    cwd: root,
    exclude: (path) => /(^|\/)(node_modules|\.git)(\/|$)/.test(path),
  });
  assert.ok(files.length > 100, `found only ${files.length} files`);

  for (const file of files) {
    it(`strips ${file} as Node does`, () => {
      const code = readFileSync(join(root, file), "utf-8");
      const expected = node(code);
      const actual = ours(code);
      if (
        typeof expected === "object" &&
        expected.code === "ERR_INVALID_TYPESCRIPT_SYNTAX"
      ) {
        // Each parser words its syntax errors its own way
        assert.equal(
          typeof actual === "object" ? actual.code : actual,
          expected.code,
        );
      } else {
        assert.deepEqual(actual, expected);
      }
    });
  }
});
