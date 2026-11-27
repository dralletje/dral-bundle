/**
 * Preload script that intercepts `node:module`'s `register` function.
 * Loaded via `--import` in a child process spawned by intercept-register.ts.
 *
 * Strategy: Use `Module.registerHooks()` (synchronous hooks API in Node >= 23)
 * to install resolve + load hooks that intercept imports of `node:module`.
 *
 * When any file imports `node:module`, the resolve hook redirects it to a
 * synthetic URL (`node-module-spy://wrapper`). The load hook then returns
 * custom JavaScript source that re-exports everything from the real
 * `node:module` but replaces the `register` export with our spy function.
 *
 * The spy function sends each intercepted call over IPC to the parent process
 * via `process.send()`.
 */

import module from "node:module";

/**
 * A synthetic URL that we redirect `node:module` imports to.
 * The load hook recognizes this URL and returns our wrapper source.
 */
const WRAPPER_URL = "node-module-spy://wrapper";

module.registerHooks({
  resolve(specifier: string, context: { parentURL?: string }, nextResolve: Function) {
    // Intercept `node:module` imports, but NOT from our own wrapper
    // (to avoid infinite recursion — the wrapper itself imports `node:module`)
    if (specifier === "node:module" && context.parentURL !== WRAPPER_URL) {
      return { url: WRAPPER_URL, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },

  load(url: string, context: unknown, nextLoad: Function) {
    if (url === WRAPPER_URL) {
      // Return a synthetic ESM module that:
      // 1. Re-exports everything from the real `node:module`
      // 2. Overrides `register` with our spy function that sends calls over IPC
      const source = `
        // Re-export everything from the real node:module
        export * from "node:module";
        export { default } from "node:module";

        // Override the \`register\` named export with our spy
        export function register(...args) {
          if (process.send) {
            process.send({ type: "register-call", args: [...args] });
          }
        }
      `;
      return { source, format: "module", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
