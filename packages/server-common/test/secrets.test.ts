import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptParts,
  decryptSecret,
  encryptionKey,
  encryptParts,
  encryptSecret,
  keyring,
  SecretKeyError,
  secretKeyVersion,
  singleKeyring,
} from '../src/secrets.js';

const jwt = 'x'.repeat(32);
const base64Key = () => randomBytes(32).toString('base64');

describe('secret encryption', () => {
  const ring = singleKeyring(encryptionKey({ NODE_ENV: 'test', JWT_ACCESS_SECRET: jwt }));

  it('round-trips with a fresh IV every time', () => {
    const a = encryptSecret('whsec_value', ring);
    const b = encryptSecret('whsec_value', ring);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^v1\./);
    expect(a).not.toContain('whsec_value');
    expect(decryptSecret(a, ring)).toBe('whsec_value');
    const parts = encryptParts('{"password":"p"}', ring);
    expect(Buffer.from(parts.iv, 'base64')).toHaveLength(12);
    expect(Buffer.from(parts.authTag, 'base64')).toHaveLength(16);
    expect(decryptParts(parts, ring)).toBe('{"password":"p"}');
  });

  it('detects tampering and wrong keys', () => {
    const parts = encryptParts('secret', ring);
    const flipped = Buffer.from(parts.ciphertext, 'base64');
    flipped[0]! ^= 1;
    expect(() =>
      decryptParts({ ...parts, ciphertext: flipped.toString('base64') }, ring),
    ).toThrow();
    expect(() =>
      decryptParts({ ...parts, authTag: Buffer.alloc(16).toString('base64') }, ring),
    ).toThrow();
    const other = singleKeyring(
      encryptionKey({ NODE_ENV: 'development', JWT_ACCESS_SECRET: 'y'.repeat(32) }),
    );
    expect(() => decryptSecret(encryptSecret('secret', ring), other)).toThrow();
    expect(() => decryptParts({ ...parts, keyVersion: 9 }, ring)).toThrow(SecretKeyError);
    expect(() => decryptSecret('nope', ring)).toThrow(SecretKeyError);
  });

  it('requires a valid key in production', () => {
    expect(() => encryptionKey({ NODE_ENV: 'production', JWT_ACCESS_SECRET: jwt })).toThrow(
      'required in production',
    );
    expect(() =>
      encryptionKey({ NODE_ENV: 'production', JWT_ACCESS_SECRET: jwt, ENCRYPTION_KEY: 'c2hvcnQ=' }),
    ).toThrow('32 bytes');
    expect(encryptionKey({ NODE_ENV: 'test', JWT_ACCESS_SECRET: jwt })).toHaveLength(32);
  });
});

describe('key rotation', () => {
  it('reads values of older key versions and writes with the current one', () => {
    const oldKey = base64Key();
    const before = keyring({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: jwt,
      ENCRYPTION_KEY: oldKey,
    });
    const stored = encryptSecret('secret', before);
    const parts = encryptParts('credential', before);
    expect(secretKeyVersion(stored)).toBe(1);

    const after = keyring({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: jwt,
      ENCRYPTION_KEY: base64Key(),
      ENCRYPTION_KEY_VERSION: 2,
      ENCRYPTION_PREVIOUS_KEYS: `1:${oldKey}`,
    });
    expect(after.current).toBe(2);
    expect(decryptSecret(stored, after)).toBe('secret');
    expect(decryptParts(parts, after)).toBe('credential');
    const rewritten = encryptSecret(decryptSecret(stored, after), after);
    expect(secretKeyVersion(rewritten)).toBe(2);
    expect(encryptParts('x', after).keyVersion).toBe(2);
  });

  it('rejects malformed previous keys', () => {
    const env = { NODE_ENV: 'test' as const, JWT_ACCESS_SECRET: jwt, ENCRYPTION_KEY_VERSION: 2 };
    expect(() => keyring({ ...env, ENCRYPTION_PREVIOUS_KEYS: 'nope' })).toThrow(SecretKeyError);
    expect(() => keyring({ ...env, ENCRYPTION_PREVIOUS_KEYS: `2:${base64Key()}` })).toThrow(
      'must not repeat',
    );
    expect(() => keyring({ ...env, ENCRYPTION_PREVIOUS_KEYS: '1:c2hvcnQ=' })).toThrow('32 bytes');
  });
});
