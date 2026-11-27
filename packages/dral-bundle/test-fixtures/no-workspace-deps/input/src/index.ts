import { join } from 'node:path';

export function getPath(a: string, b: string) {
  return join(a, b);
}
