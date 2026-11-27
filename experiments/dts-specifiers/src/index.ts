/// <reference path="./scripts/globals.ts" preserve="true" />
/// <reference path="./scripts/ambient.d.ts" preserve="true" />
import { A, aValue } from './a.ts';
import type { B } from './b.ts';
import { makeX, makeYs } from './x.ts';
import { u } from '#utils';
import type { U } from '#utils';

export * from './c.ts';
export { D } from './d.tsx';
export type { DProps } from './d.tsx';

// value import used in signature, type import used in signature
export function useA(a: A): B {
  return { b: a.a.length };
}

// hand-written import type
export type EHand = import('./e.ts').E;

// tsc-synthesized import types (X / Y never imported by name)
export const made = makeX();
export const ys = makeYs();

// dynamic import -> inferred Promise<typeof import(...)>
export const lazy = () => import('./a.ts');

// #imports in signatures
export const utilValue = u;
export function takesU(value: U): U {
  return value;
}

export const reexported = aValue;
export const g = GLOBAL_THING;
export const g2 = GLOBAL_DTS;
export declare const shapeA: AmbientShape;
export declare const shapeS: ScriptShape;
export const shapeA2 = shapeA;
export const shapeS2 = shapeS;

declare module './a.ts' {
  interface A {
    extra: number;
  }
}
