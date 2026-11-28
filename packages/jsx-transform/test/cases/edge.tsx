"use client";
import { Component, type ReactNode } from "react";

const _under = (p: { v: string }) => <q>{p.v}</q>;
const $dollar = () => <s>dollar</s>;
const Slot = (p: { icon?: ReactNode; render?: () => ReactNode; children?: ReactNode; label?: string }) => (
  <div className="slot">{p.icon}{p.render?.()}{p.children}{p.label}</div>
);

class Klass extends Component<{ n: number }> {
  Inner = (): ReactNode => <kbd>inner {this.props.n}</kbd>;
  render(): ReactNode {
    return <this.Inner />;
  }
}

export default function App(): ReactNode {
  const p = { title: "sp" } as const;
  const v = "x" as string;
  return (
    <main /* block comment in tag */ id="m" // line comment in tag
    >
      <Slot icon=<b>el-attr</b> render={() => <i>render {v as string}</i>} />
      <li key="a&amp;b" />
      <p key={1}>{v}</p>
      <Slot children="explicit">from-children</Slot>
      <div {...p} />
      <_under v="u" />
      <$dollar />
      <Klass n={7} />
      <span>{"{"}braces{"}"} &#x1F389; café 🎉 tab	here</span>
      <span data-e="&#x1F389;&lt;">e</span>
      {[<em key="1">1</em>, <em key="2">2</em>]}
      {(<>frag in parens</>) satisfies ReactNode}
    </main>
  );
}
