import type { ReactNode } from "react";
import { Fragment, type FC } from "react";

interface CardProps { title: string; children?: ReactNode; count?: number }

const Card: FC<CardProps> = ({ title, children, count = 0 }: CardProps) => (
  <section className="card" data-count={count}>
    <h2>{title}</h2>
    {children}
  </section>
);
const after1 = /*@M1*/ 1 as number;

export default function App(): ReactNode {
  const n: number = after1 satisfies number; /*@M2*/
  return (
    <>
      <Card title="one" count={n}>
        <p>nested <b>bold <i>both</i></b> text</p>
        <Fragment key="f"><span>a</span><span>b</span></Fragment>
      </Card>
      <></>
      <Card title={"two" as string} />
    </>
  );
} /*@M3*/
