/// <reference path="scripts/globals.d.ts" preserve="true" />
/// <reference path="../src/scripts/ambient.d.ts" preserve="true" />
import { A } from './a.ts';
import type { B } from './b.ts';
import type { U } from '#utils';
export * from './c.ts';
export { D } from './d.tsx';
export type { DProps } from './d.tsx';
export declare function useA(a: A): B;
export type EHand = import('./e.ts').E;
export declare const made: import("./x.ts").X;
export declare const ys: import("./x.ts").Y[];
export declare const lazy: () => Promise<typeof import("./a.ts")>;
export declare const utilValue: U;
export declare function takesU(value: U): U;
export declare const reexported: A;
export declare const g: string;
export declare const g2: string;
export declare const shapeA: AmbientShape;
export declare const shapeS: ScriptShape;
export declare const shapeA2: AmbientShape;
export declare const shapeS2: ScriptShape;
declare module './a.ts' {
    interface A {
        extra: number;
    }
}
