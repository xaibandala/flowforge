import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Env } from './env.js';

/**
 * Encryption of stored secrets (webhook signing secrets now, credentials in Phase 12), risk R7.
 * AES-256-GCM with a random 96-bit IV. Stored form: `v1.<iv>.<tag>.<ciphertext>` (base64url),
 * where `v1` names the key version so the key can be rotated later.
 */

const KEY_VERSION = 'v1';

export class SecretKeyError extends Error {
  override name = 'SecretKeyError';
}

/**
 * The 32-byte master key from `ENCRYPTION_KEY` (base64). Development and test fall back to a key
 * derived from the JWT secret so a fresh checkout runs; production refuses to start without one.
 */
export function encryptionKey(
  env: Pick<Env, 'ENCRYPTION_KEY' | 'NODE_ENV' | 'JWT_ACCESS_SECRET'>,
): Buffer {
  if (env.ENCRYPTION_KEY) {
    const key = Buffer.from(env.ENCRYPTION_KEY, 'base64');
    if (key.length !== 32)
      throw new SecretKeyError('ENCRYPTION_KEY must be 32 bytes, base64-encoded.');
    return key;
  }
  if (env.NODE_ENV === 'production')
    throw new SecretKeyError('ENCRYPTION_KEY is required in production.');
  return createHash('sha256').update(`flowforge-dev-only:${env.JWT_ACCESS_SECRET}`).digest();
}

export function encryptSecret(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [KEY_VERSION, iv, cipher.getAuthTag(), ciphertext]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.');
}

export function decryptSecret(stored: string, key: Buffer): string {
  const [version, iv, tag, ciphertext] = stored.split('.');
  if (version !== KEY_VERSION || !iv || !tag || ciphertext === undefined)
    throw new SecretKeyError('Unknown secret format.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

/** Random URL-safe token, e.g. a webhook public ID (32 chars) or signing secret. */
export function randomToken(bytes: number): string {
  return randomBytes(bytes).toString('base64url');
}
