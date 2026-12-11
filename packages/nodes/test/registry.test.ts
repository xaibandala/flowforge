import { describe, expect, it } from 'vitest';
import { nodeTypesMissingExecutors } from '../src/executors/index.js';

describe('node registry completeness', () => {
  it('has an executor for every defined node type', () => {
    expect(nodeTypesMissingExecutors()).toEqual([]);
  });
});
