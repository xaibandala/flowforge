/**
 * Workflow core: graph validation, execution engine and expression language.
 * Implemented in Phases 5 and 6 (docs/engine/execution-engine.md).
 */

/** Current version of the workflow graph JSON format (execution-engine.md §1). */
export const GRAPH_SCHEMA_VERSION = 1;

export function isSupportedGraphSchemaVersion(version: number): boolean {
  return Number.isInteger(version) && version >= 1 && version <= GRAPH_SCHEMA_VERSION;
}
