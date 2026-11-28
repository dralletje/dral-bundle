// A package's own JSX loader, as `node --import ./loaders/jsx.mjs` would run it.
// .tsx/.jsx -> JS with the automatic runtime (esbuild's transform; oxc-transform
// would do the same), inline source map so tools can trace back to the .tsx.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

registerHooks({
  load(url, context, nextLoad) {
    const path = url.startsWith('file:') ? new URL(url).pathname : '';
    if (!/\.(tsx|jsx)$/.test(path)) return nextLoad(url, context);
    const file = fileURLToPath(url);
    const source = readFileSync(file, 'utf-8');
    const { code } = transformSync(source, {
      loader: path.endsWith('.tsx') ? 'tsx' : 'jsx',
      jsx: 'automatic',
      format: 'esm',
      sourcemap: 'inline',
      sourcefile: file,
    });
    return { format: 'module', source: code, shortCircuit: true };
  },
});
