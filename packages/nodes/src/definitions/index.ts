/**
 * Browser-safe node definitions (metadata and config schemas).
 * Imported by apps/web and apps/api. Definitions are added in Phase 4.
 */
import type { NodeCategory } from '@flowforge/node-sdk';

export interface BuiltInNodeSummary {
  type: string;
  category: NodeCategory;
}

/** Registered built-in node types. Empty until Phase 4. */
export const builtInNodeTypes: readonly BuiltInNodeSummary[] = [];
