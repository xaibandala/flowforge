import { describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { parseEnv } from '@flowforge/server-common';
import { AccessTokenExpiredError, AccessTokenService } from './access-token.service.js';
import { createOpaqueToken, hashOpaqueToken } from './opaque-token.js';
import { PasswordService } from './password.service.js';
import { assertTrustedOrigin, readRefreshCookie } from './auth-cookie.js';
import { resolveLoginEmail } from './auth.service.js';
import type { Request } from 'express';

const env = parseEnv({
  APP_URL: 'https://flowforge.example',
  DATABASE_URL: 'mysql://test:test@localhost:3306/flowforge_test',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a secret with at least 32 characters',
});
const tokens = new AccessTokenService(env);

describe('access tokens', () => {
  it('round trips the subject and session and refuses a modified signature', async () => {
    const token = await tokens.sign({ id: 'user', sessionId: 'session' });
    expect(await tokens.verify(token)).toEqual({ id: 'user', sessionId: 'session' });
    const parts = token.split('.');
    parts[2] = (parts[2]![0] === 'a' ? 'b' : 'a') + parts[2]!.slice(1);
    await expect(tokens.verify(parts.join('.'))).rejects.toThrow();
  });
  it('rejects expired tokens distinctly so the client can refresh', async () => {
    const token = await new SignJWT({ sid: 'session' })
      .setSubject('user')
      .setIssuer('flowforge')
      .setAudience('flowforge-api')
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime(Math.floor(Date.now() / 1000) - 1)
      .sign(new TextEncoder().encode(env.JWT_ACCESS_SECRET));
    await expect(tokens.verify(token)).rejects.toBeInstanceOf(AccessTokenExpiredError);
  });
  it('rejects tokens issued for another audience', async () => {
    const token = await new SignJWT({ sid: 'session' })
      .setSubject('user')
      .setIssuer('flowforge')
      .setAudience('other-api')
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode(env.JWT_ACCESS_SECRET));
    await expect(tokens.verify(token)).rejects.toThrow();
  });
});

describe('passwords and opaque tokens', () => {
  it('hashes passwords with Argon2id, verifies correctly and rejects malformed hashes', async () => {
    const passwords = new PasswordService();
    const hashed = await passwords.hash('test password that is unique!');
    expect(hashed).toMatch(/^\$argon2id\$/);
    expect(await passwords.verify(hashed, 'test password that is unique!')).toBe(true);
    expect(await passwords.verify(hashed, 'incorrect')).toBe(false);
    expect(await passwords.verify('malformed', 'incorrect')).toBe(false);
    expect(await passwords.verifyDummy('unknown')).toBe(false);
  });
  it('generates independent high-entropy tokens and stores reproducible SHA-256 hashes', () => {
    const first = createOpaqueToken();
    const second = createOpaqueToken();
    expect(first.token).not.toBe(second.token);
    expect(first.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashOpaqueToken(first.token)).toBe(first.hash);
    expect(first.hash).not.toBe(first.token);
  });
});

describe('refresh-cookie boundary', () => {
  it('allows only the exact application origin, including rejecting missing origins', () => {
    for (const origin of [
      undefined,
      'http://flowforge.example',
      'https://flowforge.example.attacker.test',
      'null',
    ]) {
      expect(() => assertTrustedOrigin({ headers: { origin } } as Request, env)).toThrow();
    }
    expect(() =>
      assertTrustedOrigin({ headers: { origin: env.APP_URL } } as Request, env),
    ).not.toThrow();
  });
  it('does not accept malformed cookies', () => {
    expect(
      readRefreshCookie({ cookies: { ff_refresh: ['token'] } } as unknown as Request),
    ).toBeUndefined();
    expect(
      readRefreshCookie({ cookies: { ff_refresh: 'x'.repeat(129) } } as unknown as Request),
    ).toBeUndefined();
  });
});

describe('local admin sign-in', () => {
  it('maps the seeded alias only in development', () => {
    expect(resolveLoginEmail('admin', 'development')).toBe('admin@flowforge.local');
    expect(resolveLoginEmail('admin', 'production')).toBe('admin');
    expect(resolveLoginEmail('ada@example.com', 'development')).toBe('ada@example.com');
  });
});
