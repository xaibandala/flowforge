/**
 * Workflow core: graph validation, execution engine and expression language.
 * Validation and the expression parser arrive in Phase 5; the engine in Phase 6
 * (docs/engine/execution-engine.md).
 */

/** Current version of the workflow graph JSON format (execution-engine.md §1). */
export const GRAPH_SCHEMA_VERSION = 1;

export function isSupportedGraphSchemaVersion(version: number): boolean {
  return Number.isInteger(version) && version >= 1 && version <= GRAPH_SCHEMA_VERSION;
}

export * from './expressions/parser.js';
export * from './graph/topology.js';
export { cronError, isValidTimeZone } from './validation/cron.js';
export {
  nodeOutputHandles,
  type NodeTypeRegistry,
  type ValidateOptions,
  validateWorkflowGraph,
} from './validation/validate.js';
