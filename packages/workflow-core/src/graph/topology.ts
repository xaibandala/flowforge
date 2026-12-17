interface Edge {
  source: string;
  target: string;
}

export interface TopologicalResult {
  /** Node IDs in execution order (only nodes outside cycles). */
  order: string[];
  /** Nodes that lie on a cycle. Empty when the graph is acyclic. */
  cycle: string[];
}

/**
 * Kahn's algorithm. Nodes left over after it are on a cycle or downstream of one; trimming
 * the ones with no outgoing edge inside the leftover set keeps only the cycle members.
 */
export function topologicalSort(
  nodeIds: readonly string[],
  edges: readonly Edge[],
): TopologicalResult {
  const known = new Set(nodeIds);
  const valid = edges.filter((edge) => known.has(edge.source) && known.has(edge.target));
  const inDegree = new Map(nodeIds.map((id) => [id, 0]));
  const outgoing = new Map<string, string[]>(nodeIds.map((id) => [id, []]));
  for (const edge of valid) {
    inDegree.set(edge.target, inDegree.get(edge.target)! + 1);
    outgoing.get(edge.source)!.push(edge.target);
  }

  const queue = nodeIds.filter((id) => inDegree.get(id) === 0);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const target of outgoing.get(id)!) {
      const remaining = inDegree.get(target)! - 1;
      inDegree.set(target, remaining);
      if (remaining === 0) queue.push(target);
    }
  }

  const leftover = new Set(nodeIds.filter((id) => !order.includes(id)));
  let trimmed = true;
  while (trimmed) {
    trimmed = false;
    for (const id of leftover) {
      if (!outgoing.get(id)!.some((target) => leftover.has(target))) {
        leftover.delete(id);
        trimmed = true;
      }
    }
  }
  return { order, cycle: nodeIds.filter((id) => leftover.has(id)) };
}

/** Every node reachable from the start nodes by following edges forward. */
export function reachableFrom(starts: Iterable<string>, edges: readonly Edge[]): Set<string> {
  return walk(starts, edges, 'forward');
}

/** Every node that can reach `nodeId` (its upstream nodes), excluding itself. */
export function upstreamOf(nodeId: string, edges: readonly Edge[]): Set<string> {
  const result = walk([nodeId], edges, 'backward');
  result.delete(nodeId);
  return result;
}

function walk(starts: Iterable<string>, edges: readonly Edge[], direction: 'forward' | 'backward') {
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    const [from, to] =
      direction === 'forward' ? [edge.source, edge.target] : [edge.target, edge.source];
    next.set(from, [...(next.get(from) ?? []), to]);
  }
  const seen = new Set(starts);
  const stack = [...seen];
  while (stack.length) {
    for (const id of next.get(stack.pop()!) ?? []) {
      if (!seen.has(id)) {
        seen.add(id);
        stack.push(id);
      }
    }
  }
  return seen;
}
