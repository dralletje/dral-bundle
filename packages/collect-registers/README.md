# collect-registers

Collects `module.register()` calls from Node.js ESM loader files without executing their side effects. Each file is run in an isolated worker thread where `register()` is intercepted and its arguments are returned to the caller.

## Installation

This is a private workspace package. Add it as a dependency from the monorepo:

```json
{
  "dependencies": {
    "collect-registers": "workspace:*"
  }
}
```

## Usage

```ts
import { collect_registers } from "collect-registers";
import type { RegisterCall } from "collect-registers";

const calls: RegisterCall[] = await collect_registers("./my-loader-setup.ts");

for (const call of calls) {
  console.log(call.specifier);  // e.g. "./my-hooks.ts"
  console.log(call.parentURL);  // e.g. "file:///absolute/path/to/my-loader-setup.ts"
  console.log(call.data);       // optional transfer data, if provided
}
```

## API

### `collect_registers(filePath: string): Promise<RegisterCall[]>`

Runs `filePath` in a worker thread, intercepts all `module.register()` calls, and returns them. Relative paths are resolved against `process.cwd()`. Times out after 10 seconds.

### `RegisterCall`

```ts
interface RegisterCall {
  specifier: string;
  parentURL: string;
  data?: unknown;
}
```

- **specifier** -- the first argument to `register()` (the loader hooks module path).
- **parentURL** -- the URL used to resolve the specifier.
- **data** -- optional transfer data passed via the options object.
