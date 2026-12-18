import { describe, expect, it } from 'vitest';
import { cleanHeaders, parseBody } from '../src/modules/webhooks/webhook-intake.service.js';
import { signWebhook, verifyWebhookSignature } from '../src/modules/webhooks/webhook-signature.js';

const secret = 'whsec_test';
const body = Buffer.from('{"order":1}');
const now = 1_800_000_000;

describe('webhook signatures', () => {
  const signed = (timestamp: number, payload: Buffer = body, key = secret) =>
    verifyWebhookSignature({
      secret,
      rawBody: payload === body ? body : payload,
      timestamp: String(timestamp),
      signature: signWebhook(key, timestamp, body),
      nowSeconds: now,
    });

  it('accepts a fresh signature over the exact raw body', () => {
    expect(signWebhook(secret, now, body)).toMatch(/^v1=[0-9a-f]{64}$/);
    expect(signed(now)).toBe('ok');
    expect(signed(now - 299)).toBe('ok');
    expect(signed(now + 299)).toBe('ok');
  });

  it('rejects replays, wrong secrets and changed bodies', () => {
    expect(signed(now - 301)).toBe('TIMESTAMP_OUT_OF_RANGE');
    expect(signed(now + 301)).toBe('TIMESTAMP_OUT_OF_RANGE');
    expect(signed(now, body, 'whsec_other')).toBe('INVALID_SIGNATURE');
    expect(signed(now, Buffer.from('{"order":2}'))).toBe('INVALID_SIGNATURE');
  });

  it('rejects missing or malformed headers', () => {
    const check = (timestamp: string | undefined, signature: string | undefined) =>
      verifyWebhookSignature({ secret, rawBody: body, timestamp, signature, nowSeconds: now });
    expect(check(undefined, signWebhook(secret, now, body))).toBe('TIMESTAMP_OUT_OF_RANGE');
    expect(check('soon', signWebhook(secret, now, body))).toBe('TIMESTAMP_OUT_OF_RANGE');
    expect(check(String(now), undefined)).toBe('INVALID_SIGNATURE');
    expect(check(String(now), 'v1=abc')).toBe('INVALID_SIGNATURE');
    expect(check(String(now), signWebhook(secret, now, body).replace('v1=', 'v0='))).toBe(
      'INVALID_SIGNATURE',
    );
    // Several signatures (rotation): one valid is enough.
    expect(check(String(now), `v1=${'0'.repeat(64)}, ${signWebhook(secret, now, body)}`)).toBe(
      'ok',
    );
  });
});

describe('webhook trigger data', () => {
  it('removes credentials and the signature from headers', () => {
    expect(
      cleanHeaders({
        Authorization: 'Bearer x',
        cookie: 'c',
        'x-api-key': 'k',
        'x-flowforge-signature': 'v1=...',
        'X-FlowForge-Timestamp': '1',
        'content-type': 'application/json',
        'x-multi': ['a', 'b'],
        'x-none': undefined,
      }),
    ).toEqual({
      'x-flowforge-timestamp': '1',
      'content-type': 'application/json',
      'x-multi': 'a, b',
    });
  });

  it('parses JSON and form bodies, keeps other bodies as text', () => {
    expect(parseBody(Buffer.from('{"a":1}'), 'application/json; charset=utf-8')).toEqual({ a: 1 });
    expect(parseBody(Buffer.from('{"a":1}'), 'application/vnd.api+json')).toEqual({ a: 1 });
    expect(parseBody(Buffer.from('a=1&b=two'), 'application/x-www-form-urlencoded')).toEqual({
      a: '1',
      b: 'two',
    });
    expect(parseBody(Buffer.from('<xml/>'), 'text/xml')).toBe('<xml/>');
    expect(parseBody(Buffer.alloc(0), 'application/json')).toBeNull();
    expect(() => parseBody(Buffer.from('{bad'), 'application/json')).toThrow('not valid JSON');
  });
});
