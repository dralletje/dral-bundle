import type * as R from "react";
import { type ReactNode, useState as useS } from "react";
export type { ReactNode };

declare const something: string;
type Variant = "a" | "b";
interface ButtonProps extends Partial<Record<"id", string>> {
  variant: Variant;
  label?: string;
  onClick?: (e: R.MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}

export function Button({ variant, label = "btn", children, ...rest }: ButtonProps): R.ReactElement {
  const [count] = useS<number>(0); /*@M1*/
  return (
    <button type="button" className={`b-${variant}`} aria-label={label} {...rest}>
      {children}:{count}
    </button>
  );
}

export default function App() {
  const v: Variant = "b";
  return <Button variant={v} id="x" label={undefined!}>go<>!</></Button>; /*@M2*/
}
