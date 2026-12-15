import { Graph, layout } from '@dagrejs/dagre';
import type { WorkflowGraph } from '@flowforge/shared-types';

const NODE_WIDTH = 220;
const NODE_HEIGHT = 100;

export function autoLayout(graph: WorkflowGraph): Record<string, { x: number; y: number }> {
  const layoutGraph = new Graph().setGraph({ rankdir: 'LR', nodesep: 50, ranksep: 100 });
  layoutGraph.setDefaultEdgeLabel(() => ({}));
  for (const node of graph.nodes)
    layoutGraph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  for (const edge of graph.edges) layoutGraph.setEdge(edge.source, edge.target);
  layout(layoutGraph);
  return Object.fromEntries(
    graph.nodes.map((node) => {
      const position = layoutGraph.node(node.id);
      return [node.id, { x: position.x - NODE_WIDTH / 2, y: position.y - NODE_HEIGHT / 2 }];
    }),
  );
}
