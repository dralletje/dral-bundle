# collect-registers

## What this package does

`collect-registers` collects `register()` calls from Node.js ESM loader files without executing their side effects. It runs the target file inside an isolated worker thread, intercepts calls to `module.register()` via the Module Hooks API, and returns the captured arguments (specifier, parentURL, data) to the caller.

## Important files

### src/index.ts
Public entry point. Re-exports `collect_registers` and the `RegisterCall` type from `collect-registers.ts`.

### src/collect-registers.ts
Core logic. Spawns a `Worker` thread pointing at `worker-runner.ts`, passes the target file path via `workerData`, listens for `register-call` messages, normalizes the two `register()` call signatures (options object vs. string parentURL), and resolves with an array of `RegisterCall` objects. Enforces a 10-second timeout.

### src/worker-runner.ts
Runs inside the worker thread. Uses `Module.registerHooks()` to intercept imports of `node:module` and replace the `register` export with a spy that posts each call back to the parent via `parentPort`. After installing the hooks it dynamically imports the target file, then signals completion.

### test/collect-registers.test.ts
Tests using the Node.js built-in test runner. Two groups:

- **collect_registers** -- verifies both `register()` call formats:
  - Options object: `register(specifier, { parentURL, data })`
  - String parentURL: `register(specifier, parentURL)`
- **isolation** -- verifies:
  - The parent thread's `node:module.register` is unaffected after a call.
  - No state leaks between sequential calls.
  - Concurrent calls (`Promise.all`) do not interfere with each other.

### test/fixtures/
Two minimal loader registration files used by the tests:

- `register-with-options/register.ts` -- calls `register()` with an options object containing `parentURL` and `data`.
- `register-with-string/register.ts` -- calls `register()` with a plain string `parentURL`.

## Running tests

```sh
node --test 'test/**/*.test.ts'
```

No additional test framework is needed; tests use `node:test` and `node:assert/strict`.

## Key technical details

- **Worker thread isolation**: Each `collect_registers()` call spawns a fresh `Worker`, so the target file's side effects never reach the parent thread and state cannot leak between calls.
- **Module Hooks API interception**: `Module.registerHooks()` replaces `node:module` imports inside the worker with a synthetic module that re-exports everything from the real `node:module` but swaps `register` for a spy. A custom URL scheme (`node-module-spy://wrapper`) prevents infinite recursion when the wrapper itself imports `node:module`.
- **10-second timeout**: If the worker does not exit within 10 seconds it is terminated and the promise rejects.
- **Dual `register()` format support**: Handles both `register(specifier, parentURL)` and `register(specifier, { parentURL, data })`.
