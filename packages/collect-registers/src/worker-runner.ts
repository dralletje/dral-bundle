import { workerData, parentPort } from "node:worker_threads";
import Module from "node:module";

const port = parentPort!;
const { targetPath } = workerData as { targetPath: string };

const WRAPPER_URL = "node-module-spy://wrapper";

// Store the spy on globalThis so the synthetic module source can reference it
globalThis.__registerSpy = function registerSpy(...args: unknown[]) {
  port.postMessage({
    type: "register-call",
    args: args.map((arg) => {
      if (arg instanceof URL) return arg.href;
      return arg;
    }),
  });
};

declare global {
  var __registerSpy: (...args: unknown[]) => void;
}

Module.registerHooks({
  resolve(specifier: string, context: { parentURL?: string }, nextResolve: Function) {
    // Intercept `node:module` imports, but NOT from our own wrapper
    // (to avoid infinite recursion -- the wrapper itself imports `node:module`)
    if (specifier === "node:module" && context.parentURL !== WRAPPER_URL) {
      return { url: WRAPPER_URL, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },

  load(url: string, context: unknown, nextLoad: Function) {
    if (url === WRAPPER_URL) {
      const source = `
        // Re-export everything from the real node:module
        export * from "node:module";
        export { default } from "node:module";

        // Override the \`register\` named export with our spy
        export function register(...args) {
          globalThis.__registerSpy(...args);
        }
      `;
      return { source, format: "module", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

try {
  await import(targetPath);
  port.postMessage({ type: "done" });
} catch (error) {
  port.postMessage({ type: "error", message: String(error) });
}
