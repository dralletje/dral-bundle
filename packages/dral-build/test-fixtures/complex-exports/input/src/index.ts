import { formatName } from './utils.ts';
import type { User } from './types.ts';

export function greetUser(user: User): string {
  return `Hello, ${formatName(user)}!`;
}

export type { User } from './types.ts';
