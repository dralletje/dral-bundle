/** @import { A } from './a.ts' */
/** @import * as XMod from './x.ts' */
import type { A } from './a.js';
import type * as XMod from './x.js';
/**
 * @param {A} a
 * @returns {import('./e.ts').E}
 */
export declare function fromJs(a: A): import('./e.js').E;
/** @type {XMod.X | undefined} */
export declare let maybeX: XMod.X | undefined;
export type BAlias = import('./b.js').B;
/** @typedef {import('./b.ts').B} BAlias */
export { makeX as jsMake } from './x.js';
export declare const jsMade: XMod.X;
