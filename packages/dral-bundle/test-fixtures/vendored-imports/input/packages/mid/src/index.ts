import { greet } from 'lib/greet';

export function shout(who: string) {
  return greet(who).toUpperCase();
}
