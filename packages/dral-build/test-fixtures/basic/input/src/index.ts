import { add, multiply } from './utils/helpers.ts';
import { greet } from './greeting.ts';

export function calculate(a: number, b: number): number {
  return add(a, multiply(b, 2));
}

export { greet };
export type { Greeting } from './greeting.ts';
