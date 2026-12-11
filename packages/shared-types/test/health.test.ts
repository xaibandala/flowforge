import { describe, expect, it } from 'vitest';
import { apiErrorSchema, healthStatusSchema, summarizeHealth } from '../src/index.js';

describe('summarizeHealth', () => {
  it('is ok when every dependency is up', () => {
    expect(summarizeHealth('api', { mysql: 'up', redis: 'up' })).toEqual({
      status: 'ok',
      service: 'api',
      checks: { mysql: 'up', redis: 'up' },
    });
  });

  it('is error when any dependency is down', () => {
    expect(summarizeHealth('api', { mysql: 'up', redis: 'down' }).status).toBe('error');
  });

  it('produces values that match the shared schema', () => {
    expect(healthStatusSchema.safeParse(summarizeHealth('worker', {})).success).toBe(true);
  });
});

describe('apiErrorSchema', () => {
  it('accepts the documented error shape', () => {
    const body = { error: { code: 'NOT_FOUND', message: 'Not found', requestId: 'req_1' } };
    expect(apiErrorSchema.parse(body)).toEqual(body);
  });

  it('rejects a body without a code', () => {
    expect(apiErrorSchema.safeParse({ error: { message: 'x' } }).success).toBe(false);
  });
});
