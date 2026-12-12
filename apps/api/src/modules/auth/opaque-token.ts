import { createHash, randomBytes } from 'node:crypto';

/**
 * Random tokens for refresh tokens, email links and invitations. 32 random bytes,
 * base64url-encoded. Only the SHA-256 hash is stored (risk R7, R15), so a database
 * leak does not reveal usable tokens.
 */
export function createOpaqueToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashOpaqueToken(token) };
}

export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
