/**
 * Naively parse a shell command string to extract Node.js import loader paths.
 * 
 * Looks for `--import <path>` and `--import=<path>` patterns in the command.
 * These correspond to Node.js's `--import` flag which registers ESM loader hooks.
 *
 * @param command - A shell command string (e.g., from a package.json script)
 * @returns An array of loader paths found in the command
 */
export function extractLoaders(command: string): string[] {
  // Handle empty or whitespace-only command strings
  if (!command || !command.trim()) {
    return [];
  }

  // Split the command into tokens on whitespace
  const tokens = command.trim().split(/\s+/);
  const loaders: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;

    // Check for --import=<path> pattern
    if (token.startsWith('--import=')) {
      const loader = token.substring('--import='.length);
      if (loader && !seen.has(loader)) {
        loaders.push(loader);
        seen.add(loader);
      }
    }
    // Check for --import <path> pattern
    else if (token === '--import') {
      // Get the next token as the loader path
      const loader = tokens[i + 1];
      if (loader !== undefined) {
        if (!seen.has(loader)) {
          loaders.push(loader);
          seen.add(loader);
        }
        i++; // Skip the next token since we've consumed it
      }
      // If --import is at the end with no value, skip it
    }
  }

  return loaders;
}

/**
 * The loader flags in a NODE_OPTIONS string: --import, --require (-r),
 * --loader and --experimental-loader, with their values as written.
 */
export function loaderFlagsIn(nodeOptions: string): string[] {
  const tokens = nodeOptions.trim().split(/\s+/).filter((token) => token !== '');
  const found: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const match = token.match(/^(--import|--require|-r|--loader|--experimental-loader)(=.*)?$/);
    if (!match) continue;
    if (match[2] !== undefined) {
      found.push(token);
    } else {
      found.push(tokens[i + 1] === undefined ? token : `${token} ${tokens[i + 1]}`);
      i++;
    }
  }
  return found;
}
