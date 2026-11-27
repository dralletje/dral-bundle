export type Greeting = `hello ${string}`;

export function greet(who: string): Greeting {
  return `hello ${who}`;
}
