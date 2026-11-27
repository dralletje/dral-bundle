import type { User } from './types.ts';

export function formatName(user: User): string {
  return `${user.firstName} ${user.lastName}`;
}
