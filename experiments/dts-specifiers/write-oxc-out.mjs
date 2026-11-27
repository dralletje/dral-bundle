// Rewrite out-plain/**/*.d.ts with the PoC into out-oxc/, to typecheck the result.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { rewriteDtsSpecifiers } from './rewrite-dts-specifiers.mjs';

for (const name of readdirSync('out-plain', { recursive: true }).filter((n) => n.endsWith('.d.ts'))) {
  const target = join('out-oxc', name);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, rewriteDtsSpecifiers(readFileSync(join('out-plain', name), 'utf8'), name));
}
