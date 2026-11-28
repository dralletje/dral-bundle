import { createElement } from "react";
type P = Record<string, unknown>;
const props: P = { id: "a", className: "c", key: "pk" } as P;
const more = { title: "t" } satisfies P;

function Child(p: { id?: string; className?: string; title?: string; children?: unknown; extra?: boolean }) {
  return <i data-keys={Object.keys(p).sort().join(",")}>{p.id}</i>;
}

export default function App() {
  return (
    <div>
      <Child {...props} key="after-spread" />
      <Child key="before-spread" {...props} />
      <Child {...props} {...more} extra />
      <Child {...more} title="override" />
      <Child title="first" {...more} />
      <Child {...{ id: "lit" }}>kid</Child>
      <Child {...props} key="k2">one<b>two</b></Child>
      {[1, 2].map((i) => <Child key={i} {...more} />)}
      <input disabled value="v" readOnly />
    </div>
  ); /*@M1*/
}
