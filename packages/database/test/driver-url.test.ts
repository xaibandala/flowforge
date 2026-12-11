import { describe, expect, it } from 'vitest';
import { toDriverUrl } from '../src/index.js';

describe('toDriverUrl', () => {
  it('allows public key retrieval for MySQL 8 authentication', () => {
    const url = new URL(toDriverUrl('mysql://u:p@localhost:3306/flowforge'));
    expect(url.searchParams.get('allowPublicKeyRetrieval')).toBe('true');
    expect(url.pathname).toBe('/flowforge');
    expect(url.username).toBe('u');
  });

  it('keeps an explicit setting and other options', () => {
    const url = new URL(
      toDriverUrl('mysql://u:p@db:3306/flowforge?allowPublicKeyRetrieval=false&connectionLimit=5'),
    );
    expect(url.searchParams.get('allowPublicKeyRetrieval')).toBe('false');
    expect(url.searchParams.get('connectionLimit')).toBe('5');
  });
});
