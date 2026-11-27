export { helper } from './helpers.js';
export * from './utils.js';
export { default as defaults } from './defaults.js';
export type { Config } from './types.js';
import './side-effect.js';
export declare function loadLazy(): Promise<any>;
export declare function main(): string;
