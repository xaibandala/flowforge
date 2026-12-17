import type { WorkflowGraph } from '@flowforge/shared-types';
import { reachableFrom } from '../graph/topology.js';

type GraphNode = WorkflowGraph['nodes'][number];
type GraphEdge = WorkflowGraph['edges'][number];

export interface ExecutionPlan {
  /** Nodes to run, in order. */
  order: GraphNode[];
  /** Edges between planned nodes. */
  edges: GraphEdge[];
}

export class PlanError extends Error {
  override name = 'PlanError';
}

/** Canvas order: top to bottom, then left to right, then ID (§5.1). */
function before(a: GraphNode, b: GraphNode): number {
  return (
    a.position.y - b.position.y ||
    a.position.x - b.position.x ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/**
 * Plans a run (§5.1): the subgraph reachable from the starting trigger, in a deterministic
 * topological order. Other triggers and their exclusive branches are left out.
 */
export function planExecution(graph: WorkflowGraph, triggerNodeId: string): ExecutionPlan {
  if (!graph.nodes.some((node) => node.id === triggerNodeId))
    throw new PlanError(`Trigger node "${triggerNodeId}" is not in the workflow`);
  const included = reachableFrom([triggerNodeId], graph.edges);
  const nodes = graph.nodes.filter((node) => included.has(node.id));
  const edges = graph.edges.filter(
    (edge) => included.has(edge.source) && included.has(edge.target),
  );

  const inDegree = new Map(nodes.map((node) => [node.id, 0]));
  for (const edge of edges) inDegree.set(edge.target, inDegree.get(edge.target)! + 1);
  const ready = nodes.filter((node) => inDegree.get(node.id) === 0);
  const order: GraphNode[] = [];
  while (ready.length) {
    ready.sort(before);
    const node = ready.shift()!;
    order.push(node);
    for (const edge of edges) {
      if (edge.source !== node.id) continue;
      const remaining = inDegree.get(edge.target)! - 1;
      inDegree.set(edge.target, remaining);
      if (remaining === 0) ready.push(nodes.find((candidate) => candidate.id === edge.target)!);
    }
  }
  if (order.length !== nodes.length) throw new PlanError('The workflow contains a cycle');
  return { order, edges };
}
