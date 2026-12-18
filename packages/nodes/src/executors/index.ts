/**
 * Worker-only node executors. Imported only by apps/worker (monorepo rule 5).
 */
import type { NodeDefinition, NodeExecutor } from '@flowforge/node-sdk';
import { builtInNodeTypes, getNodeDefinition } from '../definitions/index.js';
import { errorHandler, jsonParser, logMessage, setVariables, transformData } from './data.js';
import { httpRequest } from './http-request.js';
import { sendEmail } from './send-email.js';
import { delay, ifElse, merge, switchNode } from './logic.js';
import { manualTrigger, scheduleTrigger, webhookTrigger } from './triggers.js';

export { evaluateCondition } from './logic.js';
export { authHeaders, HTTP_MAX_RESPONSE_BYTES } from './http-request.js';
export { addressList } from './send-email.js';
export { SENSITIVE_HEADERS } from './triggers.js';

export const builtInExecutors: readonly NodeExecutor[] = [
  manualTrigger,
  webhookTrigger,
  scheduleTrigger,
  httpRequest,
  sendEmail,
  logMessage,
  transformData,
  ifElse,
  switchNode,
  merge,
  delay,
  setVariables,
  jsonParser,
  errorHandler,
] as NodeExecutor[];

/** Node types that have an executor. */
export const executableNodeTypes: readonly string[] = builtInExecutors.map((item) => item.type);

/** Node types defined but not executable; must stay empty (registry completeness). */
export function nodeTypesMissingExecutors(): string[] {
  return builtInNodeTypes
    .map((node) => node.type)
    .filter((type) => !executableNodeTypes.includes(type));
}

const executors = new Map(builtInExecutors.map((executor) => [executor.type, executor]));

/** The engine's NodeRegistry (workflow-core `NodeRegistry`) for the built-in nodes. */
export function createBuiltInRegistry(): {
  getDefinition(type: string): NodeDefinition | undefined;
  getExecutor(type: string): NodeExecutor | undefined;
} {
  return { getDefinition: getNodeDefinition, getExecutor: (type) => executors.get(type) };
}
