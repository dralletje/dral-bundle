/** @import { A } from './a.ts' */
/** @import * as XMod from './x.ts' */

/**
 * @param {A} a
 * @returns {import('./e.ts').E}
 */
export function fromJs(a) {
  return { e: a.a === '' };
}

/** @type {XMod.X | undefined} */
export let maybeX;

/** @typedef {import('./b.ts').B} BAlias */
export { makeX as jsMake } from './x.ts';
export const jsMade = (await import('./x.ts')).makeX();
