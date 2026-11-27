// Static named import
import { helper } from './helpers.ts';

// Static default import
import defaults from './defaults.ts';

// Static namespace import
import * as utils from './utils.ts';

// Re-export named
export { helper } from './helpers.ts';

// Re-export all
export * from './utils.ts';

// Re-export default as named
export { default as defaults } from './defaults.ts';

// Type-only import
import type { Config } from './types.ts';

// Type-only re-export
export type { Config } from './types.ts';

// Side-effect import
import './side-effect.ts';

// Dynamic import
export async function loadLazy(): Promise<any> {
  const mod = await import('./lazy.ts');
  return mod.default;
}

export function main(): string {
  return `${helper()} ${defaults} ${utils.format('test')}`;
}
