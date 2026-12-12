import type { User as UserRecord } from '@flowforge/database';
import type { User } from '@flowforge/shared-types';

export function toUserDto(user: UserRecord): User {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    emailVerified: user.emailVerifiedAt !== null,
    createdAt: user.createdAt.toISOString(),
  };
}
