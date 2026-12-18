import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptionKey,
  encryptSecret,
  randomToken,
  SecretKeyError,
} from '../src/secrets.js';

const jwt = 'j'.repeat(32);

describe('secrets', () => {
  const key = encryptionKey({
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    NODE_ENV: 'production',
    JWT_ACCESS_SECRET: jwt,
  });

  it('round-trips with a random IV each time', () => {
    const a = encryptSecret('whsec_value', key);
    const b = encryptSecret('whsec_value', key);
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
    expect(a).not.toContain('whsec_value');
    expect(decryptSecret(a, key)).toBe('whsec_value');
  });

  it('rejects tampering, another key and unknown formats', () => {
    const stored = encryptSecret('secret', key);
    const parts = stored.split('.');
    const flipped = Buffer.from(parts[3]!, 'base64url');
    flipped[0]! ^= 1;
    expect(() =>
      decryptSecret([...parts.slice(0, 3), flipped.toString('base64url')].join('.'), key),
    ).toThrow();
    const other = encryptionKey({ NODE_ENV: 'development', JWT_ACCESS_SECRET: jwt });
    expect(() => decryptSecret(stored, other)).toThrow();
    expect(() => decryptSecret('v2.a.b.c', key)).toThrow(SecretKeyError);
  });

  it('requires a valid key in production only', () => {
    expect(() => encryptionKey({ NODE_ENV: 'production', JWT_ACCESS_SECRET: jwt })).toThrow(
      SecretKeyError,
    );
    expect(() =>
      encryptionKey({
        ENCRYPTION_KEY: 'c2hvcnQ=',
        NODE_ENV: 'development',
        JWT_ACCESS_SECRET: jwt,
      }),
    ).toThrow(SecretKeyError);
    expect(encryptionKey({ NODE_ENV: 'test', JWT_ACCESS_SECRET: jwt })).toHaveLength(32);
  });

  it('makes URL-safe random tokens', () => {
    expect(randomToken(24)).toMatch(/^[\w-]{32}$/);
    expect(randomToken(24)).not.toBe(randomToken(24));
  });
});
