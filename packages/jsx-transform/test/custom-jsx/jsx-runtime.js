// A JSX runtime that tags string elements, so a test can see a @jsxImportSource
// pragma was honoured (imported as #custom-jsx/jsx-runtime)
import * as React from "react/jsx-runtime";
const tag = (fn) => (type, props, key) => fn(type, typeof type === "string" ? { ...props, "data-runtime": "custom" } : props, key);
export const jsx = tag(React.jsx);
export const jsxs = tag(React.jsxs);
export const Fragment = React.Fragment;
