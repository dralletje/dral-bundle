/// <reference path="scripts/globals.d.ts" preserve="true" />
/// <reference path="../src/scripts/ambient.d.ts" preserve="true" />
import { A } from './a.js';
import type { B } from './b.js';
import type { U } from '#utils';
export * from './c.js';
export { D } from './d.js';
export type { DProps } from './d.js';
export declare function useA(a: A): B;
export type EHand = import('./e.js').E;
export declare const made: import("./x.js").X;
export declare const ys: import("./x.js").Y[];
export declare const lazy: () => Promise<typeof import("./a.js")>;
export declare const utilValue: U;
export declare function takesU(value: U): U;
export declare const reexported: A;
export declare const g: any;
export declare const g2: string;
export declare const shapeA: AmbientShape;
export declare const shapeS: ScriptShape;
export declare const shapeA2: AmbientShape;
export declare const shapeS2: ScriptShape;
declare module './a.js' {
    interface A {
        extra: number;
    }
}
