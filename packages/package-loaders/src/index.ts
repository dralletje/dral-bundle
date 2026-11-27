import { nodeConfigImports } from './node-config.ts';
import { scriptLoaders } from './scripts.ts';

export { loaderFlagsIn } from './scripts.ts';

/**
 * The `--import` loaders Node would apply to a package, in Node's order:
 * `nodeOptions.import` from node.config.json at its root first (as with
 * `node --config-file`), then the --import flags of its package.json
 * scripts (all scripts, in order). A loader listed twice is kept once.
 *
 * Each is as written: a path ("./register.ts", resolved from the package
 * folder as Node resolves --import from its working directory) or a package
 * name ("tsx").
 *
 * Other loader flags fail: --require, --loader and --experimental-loader in
 * a script, and require / experimental-loader in node.config.json (not
 * supported yet). NODE_OPTIONS is not read; see loaderFlagsIn.
 */
export async function packageImports(packageDir: string, packageJson: any): Promise<string[]> {
  const imports = new Set<string>(await nodeConfigImports(packageDir));

  const scripts = packageJson.scripts;
  if (scripts && typeof scripts === 'object') {
    for (const [name, command] of Object.entries(scripts)) {
      if (typeof command !== 'string') continue;
      const loaders = scriptLoaders(command);
      if (loaders.other.length > 0) {
        throw new Error(
          `package.json script "${name}" has ${loaders.other.join(', ')}: only --import loaders are supported yet`,
        );
      }
      for (const specifier of loaders.imports) imports.add(specifier);
    }
  }

  return [...imports];
}
