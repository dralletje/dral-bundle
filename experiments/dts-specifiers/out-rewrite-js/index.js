/// <reference path="./scripts/globals.ts" />
import { aValue } from './a.js';
import { makeX, makeYs } from './x.js';
import { u } from '#utils';
export * from './c.js';
export { D } from './d.jsx';
// value import used in signature, type import used in signature
export function useA(a) {
    return { b: a.a.length };
}
// tsc-synthesized import types (X / Y never imported by name)
export const made = makeX();
export const ys = makeYs();
// dynamic import -> inferred Promise<typeof import(...)>
export const lazy = () => import('./a.js');
// #imports in signatures
export const utilValue = u;
export function takesU(value) {
    return value;
}
export const reexported = aValue;
export const g = GLOBAL_THING;
