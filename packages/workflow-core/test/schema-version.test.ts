import { describe, expect, it } from 'vitest';
import { GRAPH_SCHEMA_VERSION, isSupportedGraphSchemaVersion } from '../src/index.js';

describe('isSupportedGraphSchemaVersion', () => {
  it('accepts the current version', () => {
    expect(isSupportedGraphSchemaVersion(GRAPH_SCHEMA_VERSION)).toBe(true);
  });

  it('rejects unknown and invalid versions', () => {
    expect(isSupportedGraphSchemaVersion(0)).toBe(false);
    expect(isSupportedGraphSchemaVersion(GRAPH_SCHEMA_VERSION + 1)).toBe(false);
    expect(isSupportedGraphSchemaVersion(1.5)).toBe(false);
  });
});
