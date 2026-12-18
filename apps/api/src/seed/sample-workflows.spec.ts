import { getNodeDefinition } from '@flowforge/nodes';
import { validateWorkflowGraph } from '@flowforge/workflow-core';
import { describe, expect, it } from 'vitest';
import { SAMPLE_WORKFLOWS } from './sample-workflows.js';

describe('sample workflows', () => {
  it.each(SAMPLE_WORKFLOWS.map((sample) => [sample.name, sample.graph]))(
    '%s can be published',
    (_name, graph) => {
      const result = validateWorkflowGraph(graph, { get: getNodeDefinition }, { mode: 'publish' });
      expect(result.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    },
  );
});
