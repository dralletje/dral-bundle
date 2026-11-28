import { greet } from 'lib/greet';

export function shout(who: string) {
  return greet(who).toUpperCase();
}

// The greet mid got, to compare with the one app gets itself
export { greet as greetFromMid };
