// Static named import
import { helper } from './helpers.ts.js';

// Static default import
import defaults from './defaults.ts.js';

// Static namespace import
import * as utils from './utils.ts.js';

// Re-export named
export { helper } from './helpers.ts.js';

// Re-export all
export * from './utils.ts.js';

// Re-export default as named
export { default as defaults } from './defaults.ts.js';

// Type-only import
                                         

// Type-only re-export
                                         

// Side-effect import
import './side-effect.ts.js';

// Dynamic import
export async function loadLazy()               {
  const mod = await import('./lazy.ts.js');
  return mod.default;
}

export function main()         {
  return `${helper()} ${defaults} ${utils.format('test')}`;
}
//# sourceMappingURL=index.ts.js.map
