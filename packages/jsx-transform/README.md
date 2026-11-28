# jsx-transform

Transforms only the JSX in a `.jsx` or `.tsx` file, into React's automatic-runtime calls (`_jsx`, `_jsxs`, `_Fragment`), and leaves everything else as it is, TypeScript included. A `.tsx` stays TypeScript, for Node (or another loader) to strip the types afterwards. This is what `@dral/bundle/jsx-loader` uses.

```ts
import { transformJsx } from "jsx-transform";

const { code, map } = transformJsx(source, "/path/to/view.tsx");
// code: the source with each JSX element rewritten in place; map: a source map (null without JSX)
```

- oxc-parser finds the JSX and magic-string rewrites each element in place, inner elements first, so expressions inside `{}` stay as source text. Removed text keeps its newlines: every line stays on its line
- The automatic runtime's rules, as esbuild applies them: a props object, `jsx` for one child and `jsxs` for more, `key` as the third argument, `createElement` for a `key` after a spread, lowercase or dashed tags as strings, JSX text trimmed per line, HTML entities decoded
- The runtime comes from the file's `/** @jsxImportSource … */` pragma, which TypeScript reads too (`jsx: "preserve"` takes the JSX types from it), so writing it keeps the two in step. Without one, `options.importSource`, or else `react`. The import goes on the first line, after a shebang and directives
- Not handled: the classic runtime (`@jsx` pragmas), the development runtime (`jsxDEV`), spread children (`{...items}` as a child, which React does not support either), and renaming when the file has its own `_jsx`/`_jsxs`/`_Fragment`/`_createElement`

The tests compile each case in `test/cases` with esbuild and with this transform (followed by Node's type stripping), and compare the element trees (keys included) and the rendered HTML.
