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

// registerHooks() takes the hook functions themselves, which cannot be sent
// back from this worker: fail instead of leaving them out without a word
globalThis.__registerHooksSpy = function registerHooksSpy() {
  port.postMessage({ type: "unsupported", name: "module.registerHooks()" });
  throw new Error("collect-registers cannot collect module.registerHooks() yet");
};

declare global {
  var __registerSpy: (...args: unknown[]) => void;
  var __registerHooksSpy: (...args: unknown[]) => never;
}

Module.registerHooks({
  resolve(specifier: string, context: { parentURL?: string }, nextResolve: Function) {
    // Intercept `node:module` imports, but NOT from our own wrapper
    // (to avoid infinite recursion -- the wrapper itself imports `node:module`)
    if ((specifier === "node:module" || specifier === "module") && context.parentURL !== WRAPPER_URL) {
      return { url: WRAPPER_URL, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },

  load(url: string, context: unknown, nextLoad: Function) {
    if (url === WRAPPER_URL) {
      const source = `
        // Re-export everything from the real node:module
        import realModule from "node:module";
        export * from "node:module";

        // Override \`register\` and \`registerHooks\` with our spies, as named
        // exports and on the default export (\`module.register(...)\`)
        export function register(...args) {
          globalThis.__registerSpy(...args);
        }
        export function registerHooks(...args) {
          globalThis.__registerHooksSpy(...args);
        }
        export default new Proxy(realModule, {
          get(target, property, receiver) {
            if (property === "register") return register;
            if (property === "registerHooks") return registerHooks;
            return Reflect.get(target, property, receiver);
          },
        });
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
