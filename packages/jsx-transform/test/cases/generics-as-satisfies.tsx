import type { ReactElement } from "react";

const identity = <T,>(x: T): T => x; /*@M1*/
const pair = <A, B extends string>(a: A, b: B): [A, B] => [a, b];

function List<T>(props: { items: T[]; render: (t: T) => ReactElement }) {
  return <ol>{props.items.map(props.render)}</ol>;
}

abstract class Base<T> { abstract get(): T; }
class Impl extends Base<number> { private readonly v: number = 3; get(): number { return this.v!; } }

export default function App() {
  const el = (<b>cast</b>) as ReactElement; /*@M2*/
  const sat = <i>sat</i> satisfies ReactElement;
  const x = identity<string>("id");
  const [a, b] = pair(1, "two" as const);
  return (
    <div>
      {el}{sat}{x}{a}{b}{new Impl().get()}
      <List<number> items={[1, 2]} render={(n: number) => <li key={n}>{n * 2}</li>} />
      {(identity as <T>(t: T) => T)(<span>generic call</span>)}
      {null as unknown as ReactElement}
    </div>
  ); /*@M3*/
}
