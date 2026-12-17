import type { NodeExecutor } from '@flowforge/node-sdk';
import { isPlainObject } from './shared.js';

/** Headers never exposed to the workflow (they carry secrets). */
export const SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-flowforge-signature',
  'x-api-key',
]);

/** Outputs the run's input, or the configured test input when started by hand without one. */
export const manualTrigger: NodeExecutor<{ testInput?: unknown }> = {
  type: 'manualTrigger',
  async execute({ input, config }) {
    return { kind: 'success', output: input ?? config.testInput ?? {} };
  },
};

/** Outputs `{ body, headers, query }` from the webhook request, without sensitive headers. */
export const webhookTrigger: NodeExecutor = {
  type: 'webhookTrigger',
  async execute({ input }) {
    const request = isPlainObject(input) ? input : {};
    const headers = isPlainObject(request['headers']) ? request['headers'] : {};
    return {
      kind: 'success',
      output: {
        body: request['body'] ?? null,
        headers: Object.fromEntries(
          Object.entries(headers).filter(([name]) => !SENSITIVE_HEADERS.has(name.toLowerCase())),
        ),
        query: isPlainObject(request['query']) ? request['query'] : {},
      },
    };
  },
};

/** Outputs `{ firedAt, scheduledFor }`, supplied by the scheduler (Phase 10). */
export const scheduleTrigger: NodeExecutor = {
  type: 'scheduleTrigger',
  async execute({ input }) {
    return { kind: 'success', output: input ?? {} };
  },
};
