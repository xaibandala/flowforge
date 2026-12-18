import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Env } from './env.js';

/**
 * Encryption of stored secrets: webhook signing secrets and credentials (risk R7).
 * AES-256-GCM with a random 96-bit IV per write. Every value records the version of the master
 * key that encrypted it, so the key can be rotated: add a new key version, keep the old key in
 * `ENCRYPTION_PREVIOUS_KEYS` while `pnpm reencrypt` rewrites every value, then drop it.
 */

export class SecretKeyError extends Error {
  override name = 'SecretKeyError';
}

type KeyEnv = Pick<
  Env,
  | 'ENCRYPTION_KEY'
  | 'ENCRYPTION_KEY_VERSION'
  | 'ENCRYPTION_PREVIOUS_KEYS'
  | 'NODE_ENV'
  | 'JWT_ACCESS_SECRET'
>;

export interface Keyring {
  /** Version new values are encrypted with. */
  current: number;
  keys: ReadonlyMap<number, Buffer>;
}

function decodeKey(base64: string, name: string): Buffer {
  const key = Buffer.from(base64, 'base64');
  if (key.length !== 32) throw new SecretKeyError(`${name} must be 32 bytes, base64-encoded.`);
  return key;
}

/**
 * The 32-byte master key from `ENCRYPTION_KEY` (base64). Development and test fall back to a key
 * derived from the JWT secret so a fresh checkout runs; production refuses to start without one.
 */
export function encryptionKey(
  env: Pick<Env, 'ENCRYPTION_KEY' | 'NODE_ENV' | 'JWT_ACCESS_SECRET'>,
): Buffer {
  if (env.ENCRYPTION_KEY) return decodeKey(env.ENCRYPTION_KEY, 'ENCRYPTION_KEY');
  if (env.NODE_ENV === 'production')
    throw new SecretKeyError('ENCRYPTION_KEY is required in production.');
  return createHash('sha256').update(`flowforge-dev-only:${env.JWT_ACCESS_SECRET}`).digest();
}

/**
 * Current key (`ENCRYPTION_KEY`, version `ENCRYPTION_KEY_VERSION`, default 1) plus older keys
 * still needed to read values not yet re-encrypted: `ENCRYPTION_PREVIOUS_KEYS="1:<base64>,..."`.
 */
export function keyring(env: KeyEnv): Keyring {
  const current = env.ENCRYPTION_KEY_VERSION ?? 1;
  const keys = new Map<number, Buffer>();
  for (const entry of (env.ENCRYPTION_PREVIOUS_KEYS ?? '').split(',').filter(Boolean)) {
    const [version, key] = entry.trim().split(':');
    const number = Number(version);
    if (!Number.isInteger(number) || number < 1 || !key)
      throw new SecretKeyError('ENCRYPTION_PREVIOUS_KEYS must look like "1:<base64>,2:<base64>".');
    if (number === current)
      throw new SecretKeyError('ENCRYPTION_PREVIOUS_KEYS must not repeat the current version.');
    keys.set(number, decodeKey(key, `Previous key ${number}`));
  }
  keys.set(current, encryptionKey(env));
  return { current, keys };
}

/** A key ring with one key, for tests and callers holding a single key. */
export function singleKeyring(key: Buffer, version = 1): Keyring {
  return { current: version, keys: new Map([[version, key]]) };
}

export interface EncryptedParts {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

/** Credentials store these as separate columns (schema doc §7.1). Base64. */
export function encryptParts(plaintext: string, ring: Keyring): EncryptedParts {
  const key = ring.keys.get(ring.current)!;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    keyVersion: ring.current,
  };
}

/** Throws when the key version is unknown or the value was changed (GCM tag mismatch). */
export function decryptParts(parts: EncryptedParts, ring: Keyring): string {
  const key = ring.keys.get(parts.keyVersion);
  if (!key) throw new SecretKeyError(`No key for version ${parts.keyVersion}.`);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(parts.authTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(parts.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

/** One-string form for single columns: `v<keyVersion>.<iv>.<tag>.<ciphertext>` (base64url). */
export function encryptSecret(plaintext: string, ring: Keyring): string {
  const parts = encryptParts(plaintext, ring);
  return [
    `v${parts.keyVersion}`,
    ...[parts.iv, parts.authTag, parts.ciphertext].map((value) =>
      Buffer.from(value, 'base64').toString('base64url'),
    ),
  ].join('.');
}

export function decryptSecret(stored: string, ring: Keyring): string {
  return decryptParts(parseSecret(stored), ring);
}

/** Key version of a stored one-string secret. */
export function secretKeyVersion(stored: string): number {
  return parseSecret(stored).keyVersion;
}

function parseSecret(stored: string): EncryptedParts {
  const [version, iv, tag, ciphertext] = stored.split('.');
  const keyVersion = Number(version?.slice(1));
  if (!version?.startsWith('v') || !Number.isInteger(keyVersion) || !iv || !tag)
    throw new SecretKeyError('Unknown secret format.');
  const base64 = (value: string) => Buffer.from(value, 'base64url').toString('base64');
  return { keyVersion, iv: base64(iv), authTag: base64(tag), ciphertext: base64(ciphertext ?? '') };
}

/** Random URL-safe token, e.g. a webhook public ID (32 chars) or signing secret. */
export function randomToken(bytes: number): string {
  return randomBytes(bytes).toString('base64url');
}
