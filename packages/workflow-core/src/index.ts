/**
 * Workflow core: graph validation (Phase 5), execution engine and expression language
 * (Phase 6). See docs/engine/execution-engine.md.
 */

/** Current version of the workflow graph JSON format (execution-engine.md §1). */
export const GRAPH_SCHEMA_VERSION = 1;

export function isSupportedGraphSchemaVersion(version: number): boolean {
  return Number.isInteger(version) && version >= 1 && version <= GRAPH_SCHEMA_VERSION;
}

export * from './expressions/parser.js';
export * from './expressions/evaluator.js';
export * from './graph/topology.js';
export * from './ports/index.js';
export {
  createRetryStates,
  ENGINE_LIMITS,
  type EngineDependencies,
  WorkflowEngine,
} from './engine/engine.js';
export { type ExecutionPlan, PlanError, planExecution } from './engine/planner.js';
export { cronError, isValidTimeZone, nextCronRuns } from './validation/cron.js';
export {
  nodeOutputHandles,
  type NodeTypeRegistry,
  type ValidateOptions,
  validateWorkflowGraph,
} from './validation/validate.js';
