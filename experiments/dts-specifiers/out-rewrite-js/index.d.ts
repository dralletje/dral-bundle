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
export declare const g: any;
declare module './a.ts' {
    interface A {
        extra: number;
    }
}
