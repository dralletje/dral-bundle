// Run the PoC over every emitted .d.ts in out-plain, plus hand-written edge cases.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { rewriteDtsSpecifiers } from './rewrite-dts-specifiers.mjs';
import { rewriteImportPaths } from '../../packages/dral-build/src/rewrite-imports.ts';

const outDir = process.argv[2] ?? 'out-plain';
const cases = readdirSync(outDir, { recursive: true })
  .filter((name) => name.endsWith('.d.ts'))
  .map((name) => ({ name: join(outDir, name), code: readFileSync(join(outDir, name), 'utf8') }));

cases.push({
  name: 'edge-cases.d.ts',
  code: [
    '/** héllo 🎉 — non-ASCII before specifiers checks UTF-16 spans */',
    "import x = require('./cjs.cts');",
    "import type { M } from './m.mts';",
    "import type { Decl } from './types.d.ts';",
    "import type { Pkg } from 'some-pkg/file.ts';",
    "export type T = import('../up.tsx', { with: { 'resolution-mode': 'import' } }).T;",
    "declare module 'bare-module' { }",
    'declare namespace NotAModule { }',
    "/** comment mentioning from './comment.ts' */",
    "export declare const s: \"from './string.ts'\";",
    '',
  ].join('\n'),
});

for (const { name, code } of cases) {
  const oxc = rewriteDtsSpecifiers(code, name);
  if (oxc === code) continue;
  console.log(`===== ${name} (oxc PoC)\n${oxc}`);
  const regex = rewriteImportPaths(code);
  if (regex !== oxc) console.log(`----- ${name} (current regex differs)\n${regex}`);
}
