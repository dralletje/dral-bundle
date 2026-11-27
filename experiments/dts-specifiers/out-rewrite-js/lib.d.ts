/** @import { A } from './a.ts' */
/** @import * as XMod from './x.ts' */
import type { A } from './a.ts';
import type * as XMod from './x.ts';
/**
 * @param {A} a
 * @returns {import('./e.ts').E}
 */
export declare function fromJs(a: A): import('./e.ts').E;
/** @type {XMod.X | undefined} */
export declare let maybeX: XMod.X | undefined;
export type BAlias = import('./b.ts').B;
/** @typedef {import('./b.ts').B} BAlias */
export { makeX as jsMake } from './x.ts';
export declare const jsMade: XMod.X;
