import { describe, expect, it } from 'vitest';
import { emptyWorkflowGraph, workflowGraphSchema } from '../src/graph.js';

describe('workflow graph format', () => {
  it('starts a new workflow with a Manual Trigger', () => {
    expect(workflowGraphSchema.parse(emptyWorkflowGraph).nodes[0]?.type).toBe('manualTrigger');
  });

  it('rejects an unsupported graph version and invalid node settings', () => {
    expect(workflowGraphSchema.safeParse({ ...emptyWorkflowGraph, schemaVersion: 2 }).success).toBe(
      false,
    );
    const graph = JSON.parse(JSON.stringify(emptyWorkflowGraph)) as typeof emptyWorkflowGraph;
    graph.nodes[0]!.settings = { timeoutMs: -1 };
    expect(workflowGraphSchema.safeParse(graph).success).toBe(false);
  });

  it('enforces the graph size limit before persistence', () => {
    const graph = JSON.parse(JSON.stringify(emptyWorkflowGraph)) as typeof emptyWorkflowGraph;
    graph.nodes[0]!.config = { data: 'x'.repeat(2 * 1024 * 1024) };
    expect(workflowGraphSchema.safeParse(graph).success).toBe(false);
  });
});
