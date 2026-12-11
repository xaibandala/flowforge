import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError, parseEnv } from '../src/env.js';

const validEnv = {
  APP_URL: 'http://localhost:5173',
  DATABASE_URL: 'mysql://flowforge:flowforge@localhost:3306/flowforge',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
};

describe('parseEnv', () => {
  it('applies defaults for optional values', () => {
    const env = parseEnv(validEnv);
    expect(env.NODE_ENV).toBe('development');
    expect(env.API_PORT).toBe(3000);
    expect(env.DEMO_MODE).toBe(false);
    expect(env.WORKER_CONCURRENCY).toBe(5);
  });

  it('coerces numbers and booleans from strings', () => {
    const env = parseEnv({ ...validEnv, API_PORT: '4000', DEMO_MODE: 'true' });
    expect(env.API_PORT).toBe(4000);
    expect(env.DEMO_MODE).toBe(true);
  });

  it('lists every invalid variable', () => {
    try {
      parseEnv({ ...validEnv, DATABASE_URL: 'postgres://x', JWT_ACCESS_SECRET: 'short' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidEnvironmentError);
      const issues = (error as InvalidEnvironmentError).issues.join('\n');
      expect(issues).toContain('DATABASE_URL');
      expect(issues).toContain('JWT_ACCESS_SECRET');
    }
  });

  it('never includes secret values in the error message', () => {
    const secret = 'too-short-secret';
    try {
      parseEnv({ ...validEnv, JWT_ACCESS_SECRET: secret });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain(secret);
    }
  });
});
