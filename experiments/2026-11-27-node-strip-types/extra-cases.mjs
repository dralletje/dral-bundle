// Extra packages for run-all-strip.mjs (EXTRA=1): formats and type-only imports.
const pkg = (name, extra = {}) => JSON.stringify({ name, version: '1.0.0', type: 'module', main: 'src/index.ts', ...extra }, null, 2);
const tsconfig = JSON.stringify({ compilerOptions: { module: 'nodenext', allowImportingTsExtensions: true, strict: true, noEmit: true } });

export const extra = {
  'formats-mts-cts-cjs': {
    'package.json': pkg('formats'),
    'tsconfig.json': tsconfig,
    'src/index.ts': `import { m } from './m.mts';
import legacy from './legacy.cjs';
import c from './c.cts';
export const values = (): string[] => [m, legacy.name, c.name];
`,
    'src/m.mts': `export const m: string = 'mts';\n`,
    'src/legacy.cjs': `const helper = require('./helper.cjs');\nmodule.exports = { name: 'cjs ' + helper.x };\n`,
    'src/helper.cjs': `exports.x = 'helper';\n`,
    'src/c.cts': `const h = require('./helper.cjs') as { x: string };\nmodule.exports = { name: 'cts ' + h.x };\n`,
  },
  'type-binding-without-type-keyword': {
    'package.json': pkg('tb'),
    'tsconfig.json': tsconfig,
    'src/index.ts': `import { Config, make } from './types.ts';
export const created: Config = make();
`,
    'src/types.ts': `export interface Config { name: string }
export const make = (): Config => ({ name: 'made' });
`,
  },
  'inline-type-only-import': {
    'package.json': pkg('ito'),
    'tsconfig.json': tsconfig,
    'src/index.ts': `import { type Config } from './types.ts';
export const created: Config = { name: 'x' };
`,
    'src/types.ts': `export interface Config { name: string }
(globalThis as any).typesRan = true;
console.log('types.ts evaluated');
`,
  },
};
