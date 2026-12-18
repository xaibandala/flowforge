import { describe, expect, it } from 'vitest';
import { secretForms } from '../src/credentials/credential-resolver.js';
import { REDACTED, SecretRedactor } from '../src/credentials/redactor.js';

describe('SecretRedactor', () => {
  it('replaces secrets anywhere in stored values, per execution', () => {
    const redactor = new SecretRedactor();
    redactor.add('ex1', ['s3cret-token', 'abc']); // too short to redact safely
    const value = {
      output: { headers: { authorization: 'Bearer s3cret-token' }, list: ['x s3cret-token y'] },
      message: 'abc',
      when: new Date(0),
      count: 3,
    };
    expect(redactor.redact('ex1', value)).toEqual({
      output: { headers: { authorization: `Bearer ${REDACTED}` }, list: [`x ${REDACTED} y`] },
      message: 'abc',
      when: new Date(0),
      count: 3,
    });
    expect(redactor.redact('ex2', value)).toBe(value);
    redactor.clear('ex1');
    expect(redactor.redact('ex1', value)).toBe(value);
  });

  it('replaces the longer of two overlapping secrets whole', () => {
    const redactor = new SecretRedactor();
    redactor.add('ex1', ['pass', 'password123']);
    expect(redactor.redact('ex1', 'password123 pass')).toBe(`${REDACTED} ${REDACTED}`);
  });

  it('knows the forms a secret takes once used', () => {
    expect(secretForms('httpBasic', { username: 'ada', password: 'p@ss word' })).toEqual(
      expect.arrayContaining([
        'p@ss word',
        'p%40ss%20word',
        Buffer.from('ada:p@ss word').toString('base64'),
      ]),
    );
    expect(secretForms('smtp', { host: 'h', username: 'u', password: 'pw"x' })).toEqual(
      expect.arrayContaining(['pw"x', 'pw\\"x']),
    );
    expect(secretForms('smtp', { host: 'h', password: '' })).toEqual([]);
  });
});
