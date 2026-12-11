/**
 * Node SDK: the contract every workflow node type implements.
 * Full interfaces (NodeDefinition, NodeExecutor, NodeContext) arrive in Phase 4 and 7,
 * following docs/engine/execution-engine.md §3.
 */

export const NODE_CATEGORIES = ['trigger', 'action', 'logic', 'utility'] as const;
export type NodeCategory = (typeof NODE_CATEGORIES)[number];

export function isNodeCategory(value: string): value is NodeCategory {
  return (NODE_CATEGORIES as readonly string[]).includes(value);
}
