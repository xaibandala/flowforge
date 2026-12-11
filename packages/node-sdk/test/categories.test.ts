import { describe, expect, it } from 'vitest';
import { isNodeCategory } from '../src/index.js';

describe('isNodeCategory', () => {
  it('accepts known categories', () => {
    expect(isNodeCategory('trigger')).toBe(true);
    expect(isNodeCategory('logic')).toBe(true);
  });

  it('rejects unknown categories', () => {
    expect(isNodeCategory('script')).toBe(false);
  });
});
