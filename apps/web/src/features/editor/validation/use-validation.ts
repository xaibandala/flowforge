import { useMemo } from 'react';
import { getNodeDefinition } from '@flowforge/nodes';
import type { ValidationIssue, ValidationResult, WorkflowGraph } from '@flowforge/shared-types';
import { type NodeTypeRegistry, validateWorkflowGraph } from '@flowforge/workflow-core';
import { useEditorStore } from '../editor-store';

const registry: NodeTypeRegistry = { get: getNodeDefinition };

/** Publish-time validation of a graph: the same code the API runs on publish (F8). */
export function validateForPublish(graph: WorkflowGraph): ValidationResult {
  return validateWorkflowGraph(graph, registry, { mode: 'publish' });
}

/** Validates the editor's graph whenever it changes. */
export function useGraphValidation(): ValidationResult {
  const graph = useEditorStore((state) => state.graph);
  return useMemo(() => validateForPublish(graph), [graph]);
}

export function issuesFor(
  issues: readonly ValidationIssue[],
  match: { nodeId?: string; edgeId?: string },
): ValidationIssue[] {
  return issues.filter((issue) =>
    match.edgeId ? issue.edgeId === match.edgeId : issue.nodeId === match.nodeId,
  );
}
