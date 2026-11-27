# mock-register experiments

Experiments to find the best way to intercept `node:module`'s `register()` calls from ESM loader registration files, without static analysis.

## Problem

ESM loader files call `register()` from `node:module`:

```typescript
import { register } from "node:module"
register("./hooks.ts", { parentURL: import.meta.url, data: { ... } })
```

We want to collect these calls programmatically to understand what loaders are being registered, without actually running them.

## Approaches tried

### monkey-patch (deleted)

Tried to patch `Module.register` at runtime. **Failed** -- ESM module namespaces are sealed exotic objects. `import { register }` bindings resolve at link time to internal functions, not through property lookups.

### custom-loader (child process + `--import` preload)

Uses `child_process.fork()` with `--import` to load a preload script that installs `Module.registerHooks()` resolve+load hooks. The hooks redirect `node:module` imports to a synthetic wrapper that replaces `register` with a spy. Results sent back via IPC (`process.send()`, structuredClone).

- No source manipulation
- No special Node flags needed by the consumer
- ~75ms per call (child process spawn overhead)
- Fully isolated (separate process)

### vm-module (vm.SourceTextModule sandbox)

Reads target files from disk and executes them in a `vm.SourceTextModule` with a custom linker that returns a `vm.SyntheticModule` for `node:module` with a mocked `register`.

- ~1ms per call (fastest)
- Requires `--experimental-vm-modules`
- **Cannot handle relative imports** -- the linker only knows about `node:*` specifiers, so any `import "./foo.ts"` in the target file fails
- Objects from VM context have different prototypes (need JSON round-trip for comparison)

### worker-thread (source transformation)

Runs target in a Worker thread. Uses `Module.registerHooks()` load hook to **rewrite source code**, replacing `import { register } from "node:module"` with `const register = globalThis.__patchedRegister`. Results sent via `parentPort.postMessage()`.

- ~30ms per call
- No special Node flags
- Works with relative imports and transitive dependencies
- Source manipulation is fragile (regex-based)

### test-mock (Node's mock.module API)

Uses `mock.module("node:module", { namedExports: { register: spy } })` from `node:test`.

- ~1-3ms per call
- Requires `--experimental-test-module-mocks`
- Only usable inside Node's test runner context
- Simplest implementation

### worker-hooks (winner)

Hybrid of custom-loader's hook technique + worker-thread's execution model. Uses `Module.registerHooks()` resolve+load hooks (no source manipulation) inside a Worker thread (faster than child process). Results sent via `parentPort.postMessage()` (structuredClone).

- ~30ms per call
- No special Node flags
- No source manipulation
- Same-process (Worker thread = separate V8 isolate)
- Fully isolated: hooks don't affect parent thread, no globalThis leakage, concurrent-safe
- Handles relative imports and transitive dependencies

## Results matrix

| Approach | Basic | Relative imports | Transitive deps | Speed | Flags | Source manip |
|---|---|---|---|---|---|---|
| custom-loader | pass | pass | pass | ~75ms | None | No |
| vm-module | pass | **fail** | **fail** | ~1ms | `--experimental-vm-modules` | No |
| worker-thread | pass | pass | pass | ~30ms | None | Yes (fragile) |
| test-mock | pass | pass | pass | ~1-3ms | `--experimental-test-module-mocks` | No |
| **worker-hooks** | **pass** | **pass** | **pass** | **~30ms** | **None** | **No** |

## Winner: worker-hooks

Promoted to `packages/collect-registers`.

## How it works

1. `collect_registers(filePath)` spawns a Worker thread running `worker-runner.ts`
2. The worker installs `Module.registerHooks()` with:
   - **Resolve hook**: redirects `node:module` imports to `node-module-spy://wrapper` (except from the wrapper itself, to avoid recursion)
   - **Load hook**: returns synthetic ESM source for the wrapper that re-exports everything from real `node:module` but overrides `register` with a spy on `globalThis`
3. The spy calls `parentPort.postMessage()` with the register call arguments
4. The worker dynamically imports the target file
5. The parent collects messages, normalizes arguments, returns `RegisterCall[]`

Communication uses structuredClone (via Worker message passing), which is fine since `register()` arguments are always plain serializable data.
