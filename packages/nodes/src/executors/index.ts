/**
 * Worker-only node executors. Imported only by apps/worker (monorepo rule 5).
 * Executors are added in Phase 7.
 */
import { builtInNodeTypes } from '../definitions/index.js';

/** Node types that have an executor. Empty until Phase 7. */
export const executableNodeTypes: readonly string[] = [];

/** Node types defined but not yet executable; must be empty once Phase 7 is complete. */
export function nodeTypesMissingExecutors(): string[] {
  return builtInNodeTypes
    .map((node) => node.type)
    .filter((type) => !executableNodeTypes.includes(type));
}
