// Extra packages for TS-only / edge syntax. Each is { files }, written as a package.
const tsconfig = (extra = {}) => JSON.stringify({ compilerOptions: { module: 'nodenext', allowImportingTsExtensions: true, strict: true, jsx: 'react-jsx', noEmit: true, ...extra } });
const pkg = (name, extra = {}) => JSON.stringify({ name, version: '1.0.0', type: 'module', main: 'src/index.ts', ...extra }, null, 2);

export const probes = {
  'enum': {
    'package.json': pkg('p-enum'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `export enum Color { Red, Green = 5, Blue }
export enum Str { A = 'a', B = 'b' }
export enum Computed { X = 1 << 2, Y = X | 1, Z = 'z'.length }
enum Merged { One = 1 }
enum Merged { Two = 2 }
export const merged = () => [Merged.One, Merged.Two, Merged[1]];
export const reverse = () => Color[5];
`,
  },
  'const-enum': {
    'package.json': pkg('p-const-enum'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `import { Dir } from './dir.ts';
const enum Local { A = 1, B = A * 2 }
export const local = () => [Local.A, Local.B];
export const imported = () => [Dir.Up, Dir.Down];
`,
    'src/dir.ts': `export const enum Dir { Up = 'UP', Down = 'DOWN' }
`,
  },
  'namespace': {
    'package.json': pkg('p-namespace'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `export namespace Shapes {
  export const sides = 4;
  export function area(n: number) { return n * n; }
  export namespace Inner { export const deep = 'deep'; }
}
namespace Shapes { export const extra = 'merged'; }
declare namespace Ambient { const x: number }
export const use = () => [Shapes.sides, Shapes.area(3), Shapes.Inner.deep, Shapes.extra];
`,
  },
  'parameter-properties': {
    'package.json': pkg('p-param-props'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `class Base { constructor() { (this as any).order = ['base']; } }
export class Point extends Base {
  z = 'field';
  constructor(public x: number = 1, private readonly y: number = 2, protected w?: number) { super(); }
  get sum() { return this.x + this.y; }
}
export const make = () => { const p = new Point(); return { x: p.x, sum: p.sum, keys: Object.keys(p) }; };
`,
  },
  'class-fields-define': {
    // useDefineForClassFields: esbuild reads it from tsconfig; oxc-transform has no tsconfig
    'package.json': pkg('p-class-fields'),
    'tsconfig.json': tsconfig({ target: 'ES2020', useDefineForClassFields: false }),
    'src/index.ts': `class Base { set x(v: number) { (this as any).setterRan = v; } }
export class Child extends Base { x = 5; declare y: number; z!: string; }
export const make = () => { const c = new Child(); return { own: Object.keys(c), setterRan: (c as any).setterRan }; };
`,
  },
  'decorators-legacy': {
    'package.json': pkg('p-dec-legacy'),
    'tsconfig.json': tsconfig({ experimentalDecorators: true }),
    'src/index.ts': `export const log: string[] = [];
function sealed(ctor: Function) { log.push('class:' + ctor.name); }
function method(_t: any, key: string, desc: PropertyDescriptor) { log.push('method:' + key); return desc; }
function param(_t: any, key: string, index: number) { log.push('param:' + key + ':' + index); }
@sealed
export class Greeter {
  @method greet(@param name: string) { return 'hi ' + name; }
}
export const result = () => [...log, new Greeter().greet('x')];
`,
  },
  'decorators-standard': {
    'package.json': pkg('p-dec-standard'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `export const log: string[] = [];
function logged(value: any, context: ClassMethodDecoratorContext) { log.push(String(context.name)); return function (this: any, ...args: any[]) { return 'decorated:' + value.apply(this, args); }; }
function tag(value: any, context: ClassDecoratorContext) { log.push('class:' + String(context.name)); }
@tag
export class Svc {
  @logged run() { return 'ran'; }
  @logged static stat() { return 's'; }
}
export const result = () => [...log, new Svc().run(), Svc.stat()];
`,
  },
  'accessor': {
    'package.json': pkg('p-accessor'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `export class Box { accessor value = 3; static accessor count = 1; }
export const result = () => { const b = new Box(); b.value = 9; return [b.value, Box.count, Object.keys(b)]; };
`,
  },
  'using': {
    'package.json': pkg('p-using'),
    'tsconfig.json': tsconfig({ lib: ['esnext'] }),
    'src/index.ts': `export const log: string[] = [];
const res = (n: string) => ({ [Symbol.dispose]() { log.push('dispose ' + n); } });
const ares = (n: string) => ({ async [Symbol.asyncDispose]() { log.push('async dispose ' + n); } });
export function sync() { { using a = res('a'); using b = res('b'); log.push('body'); } return [...log]; }
export async function asyncUsing() { log.length = 0; { await using c = ares('c'); log.push('abody'); } return [...log]; }
`,
  },
  'satisfies-misc': {
    'package.json': pkg('p-satisfies'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `type Cfg = { a: number };
export const cfg = { a: 1 } satisfies Cfg;
export const asserted = (<any>'x') as string;
export const nonNull = () => ([1] as number[] | undefined)!.length;
function over(a: string): string; function over(a: number): number; function over(a: any) { return a; }
export const overloaded = () => over('o');
export abstract class Abs { abstract f(): void; declare g: number; }
export const gen = <T,>(x: T) => x;
export type { Cfg };
export const instExpr = () => { const f = gen<string>; return f('i'); };
`,
  },
  'import-equals-require': {
    'package.json': pkg('p-import-equals'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `import path = require('node:path');
import fs = require('node:fs');
export const joined = () => path.join('a', 'b');
export const hasRead = () => typeof fs.readFileSync;
`,
  },
  'export-equals': {
    'package.json': pkg('p-export-equals'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `const value = { answer: 42 };
export = value;
`,
  },
  'cjs-source': {
    // a real CommonJS .cjs file reached from an ESM index
    'package.json': pkg('p-cjs'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `import legacy from './legacy.cjs';
import { named } from './legacy.cjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const viaImport = () => legacy.hello();
export const viaNamed = () => named;
export const viaRequire = () => require('./legacy.cjs').hello();
`,
    'src/legacy.cjs': `const os = require('node:os');
exports.named = 'named-' + typeof os.platform;
module.exports.hello = () => 'hello from cjs';
`,
  },
  'mjs-and-jsx-js': {
    'package.json': pkg('p-mjs'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `import { m } from './plain.mjs';
import { View } from './view.jsx';
export const fromMjs = () => m;
export const fromJsx = () => View();
`,
    'src/plain.mjs': `export const m = 'mjs ' + (1 ?? 2);
`,
    'src/view.jsx': `export function View() { return <><b key="k">jsx in .jsx</b></>; }
`,
  },
  'lowering-node14': {
    'package.json': pkg('p-lower', { engines: { node: '>=14' } }),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `export class Counter {
  static #instances = 0;
  #n = 0;
  static { Counter.#instances = 100; }
  inc() { this.#n ||= 0; this.#n++; return this.#n; }
  static get instances() { return Counter.#instances; }
  has(o: object) { return #n in o; }
}
export const logical = () => { let a: any = null; a ??= 'set'; let b = 0; b ||= 7; return [a, b, [1, 2, 3].at(-1), Object.hasOwn({ x: 1 }, 'x')]; };
export const counter = () => { const c = new Counter(); c.inc(); return [c.inc(), Counter.instances, c.has(c), c.has({})]; };
export const re = () => /(?<year>\\d{4})/v.exec('in 2026')?.groups?.year;
`,
  },
  'node20-decorators-accessor': {
    'package.json': pkg('p-node20-dec', { engines: { node: '>=20' } }),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `export const log: string[] = [];
function logged(value: any, context: ClassMethodDecoratorContext) { log.push(String(context.name)); return function (this: any, ...args: any[]) { return 'decorated:' + value.apply(this, args); }; }
function tag(value: any, context: ClassDecoratorContext) { log.push('class:' + String(context.name)); }
@tag
export class Svc {
  @logged run() { return 'ran'; }
  accessor value = 3;
}
export const result = () => { const s = new Svc(); s.value = 9; return [...log, s.run(), s.value, Object.keys(s)]; };
`,
  },
  'node20-using': {
    'package.json': pkg('p-node20-using', { engines: { node: '>=20' } }),
    'tsconfig.json': tsconfig({ lib: ['esnext'] }),
    'src/index.ts': `export const log: string[] = [];
const res = (n: string) => ({ [Symbol.dispose]() { log.push('dispose ' + n); } });
export function sync() { log.length = 0; { using a = res('a'); using b = res('b'); log.push('body'); } return [...log]; }
`,
  },
  'map-tsx-rewrite': {
    'package.json': pkg('p-map', { main: 'src/index.ts' }),
    'tsconfig.json': tsconfig({ lib: ['esnext', 'dom'] }),
    'src/index.ts': `import { view } from './view.tsx'; export const useView = view; export const afterImport = 'same line as the import';
export const makeWorker = () => new Worker(new URL('./thread.tsx', import.meta.url)); export const afterWorkerUrl = 'same line as new URL';
export const resolved = import.meta.resolve('./view.tsx'); export const afterResolve = 'same line as resolve';
`,
    'src/view.tsx': `export const view = <i>view</i>;
`,
    'src/thread.tsx': `export const thread: string = 'thread';
`,
  },
  'jsx-variants': {
    'package.json': pkg('p-jsx', { main: 'src/index.tsx' }),
    'tsconfig.json': tsconfig(),
    'src/index.tsx': `const props = { id: 'p', key: 'spread-key' };
export const spreadKey = () => <div {...props} />;
export const keyAfter = () => <div {...props} key="explicit" />;
export const frag = () => <><span>a</span>{' '}<span>b</span></>;
export const ns = () => <svg xlinkHref="#x" data-x="1" />;
export const entity = () => <p>&amp; &copy; {"x"}</p>;
`,
  },
  'top-level-await-and-dynamic': {
    'package.json': pkg('p-tla'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `const mod = await import('./lazy.ts');
export const lazy = () => mod.value;
export const template = () => import(\`./lazy.ts\`).then((m) => m.value);
export const viaResolve = () => import.meta.resolve('./lazy.ts').endsWith('lazy.js');
`,
    'src/lazy.ts': `export const value: string = 'lazy';
`,
  },
  'type-only-elision': {
    'package.json': pkg('p-elision'),
    'tsconfig.json': tsconfig(),
    'src/index.ts': `import { Thing, helper } from './things.ts';
import Default from './things.ts';
import * as NS from './things.ts';
import type { OnlyType } from './things.ts';
import { type Mixed, other } from './things.ts';
import './side.ts';
let x: Thing | OnlyType | Mixed | Default | NS.Thing;
export const result = () => [helper(), other];
`,
    'src/things.ts': `export interface Thing { a: 1 }
export type OnlyType = string;
export type Mixed = number;
export const helper = () => 'helper';
export const other = 'other';
export default interface D {}
`,
    'src/side.ts': `(globalThis as any).sideRan = ((globalThis as any).sideRan ?? 0) + 1;
export {};
`,
  },
};
