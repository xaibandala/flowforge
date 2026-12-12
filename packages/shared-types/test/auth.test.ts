import { describe, expect, it } from 'vitest';
import {
  changePasswordRequestSchema,
  emailSchema,
  loginRequestSchema,
  registerRequestSchema,
} from '../src/index.js';

describe('emailSchema', () => {
  it('trims and lower-cases', () => {
    expect(emailSchema.parse('  Ada@Example.COM ')).toBe('ada@example.com');
  });

  it('rejects invalid addresses', () => {
    expect(emailSchema.safeParse('not-an-email').success).toBe(false);
  });
});

describe('registerRequestSchema', () => {
  const valid = { email: 'ada@example.com', password: 'correct horse battery', name: 'Ada' };

  it('accepts a valid registration', () => {
    expect(registerRequestSchema.parse(valid)).toEqual(valid);
  });

  it('requires at least 12 password characters', () => {
    const result = registerRequestSchema.safeParse({ ...valid, password: 'short' });
    expect(result.success).toBe(false);
  });

  it('rejects a password equal to the email', () => {
    const result = registerRequestSchema.safeParse({ ...valid, password: 'Ada@Example.com' });
    expect(result.error?.issues[0]?.path).toEqual(['password']);
  });
});

describe('loginRequestSchema', () => {
  it('accepts the local admin alias without relaxing registration emails', () => {
    expect(loginRequestSchema.parse({ email: 'admin', password: 'admin' }).email).toBe('admin');
    expect(
      registerRequestSchema.safeParse({ email: 'admin', password: 'admin', name: 'Admin' }).success,
    ).toBe(false);
  });
});

describe('changePasswordRequestSchema', () => {
  it('rejects reusing the current password', () => {
    const same = 'correct horse battery';
    expect(
      changePasswordRequestSchema.safeParse({ currentPassword: same, newPassword: same }).success,
    ).toBe(false);
  });
});
