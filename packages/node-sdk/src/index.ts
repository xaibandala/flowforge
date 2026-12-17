import type { z } from 'zod';

export const NODE_CATEGORIES = ['trigger', 'action', 'logic', 'utility'] as const;
export type NodeCategory = (typeof NODE_CATEGORIES)[number];

export function isNodeCategory(value: string): value is NodeCategory {
  return (NODE_CATEGORIES as readonly string[]).includes(value);
}

export interface HandleSpec {
  id: string;
  label: string;
}

export interface ConfigField {
  key: string;
  label: string;
  kind: 'text' | 'textarea' | 'select' | 'checkbox' | 'number' | 'json' | 'cron';
  description?: string;
  options?: readonly { value: string; label: string }[];
}

/** Browser-safe metadata and validation for a node type. Executors live in a separate entry point. */
export interface NodeDefinition {
  type: string;
  typeVersion: number;
  category: NodeCategory;
  displayName: string;
  description: string;
  icon: string;
  inputs: readonly HandleSpec[];
  outputs: readonly HandleSpec[] | ((config: Record<string, unknown>) => readonly HandleSpec[]);
  configSchema: z.ZodType;
  defaultConfig: Record<string, unknown>;
  fields: readonly ConfigField[];
  outputSchema?: z.ZodType;
  credentialSlots?: readonly { name: string; type: string; required: boolean }[];
}

export type ExecutionMode = 'MANUAL' | 'TEST' | 'TRIGGER' | 'RETRY';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface NodeContext<TConfig = unknown> {
  /** Config with expressions already resolved. */
  config: TConfig;
  /** Upstream output, or `{ in_1, in_2, ... }` (active inputs only) for Merge. */
  input: unknown;
  /** Aborted on timeout or cancellation. */
  signal: AbortSignal;
  log: {
    debug(message: string): void;
    info(message: string): void;
    warn(message: string): void;
    error(message: string): void;
  };
  execution: { id: string; workflowId: string; mode: ExecutionMode };
  /** Input handles that have an edge, active or not (Merge `requireAll`). */
  connectedInputs: readonly string[];
  /** Set when a waiting node is resumed. */
  resumeState?: unknown;
}

export type NodeResult =
  | {
      kind: 'success';
      output: unknown;
      /** Output handles to activate. Default `['main']`. */
      branches?: string[];
      /** Values to add to `$vars` for later nodes (Set Variables). */
      variables?: Record<string, unknown>;
    }
  | { kind: 'wait'; resumeAt: Date; state?: unknown };

/**
 * Throw from an executor to fail a node. `retryable` errors (network, 5xx, 429, timeouts)
 * are retried when the node has a retry setting; others fail at once.
 */
export class NodeError extends Error {
  override name = 'NodeError';
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

export interface NodeExecutor<TConfig = unknown> {
  type: string;
  execute(context: NodeContext<TConfig>): Promise<NodeResult>;
}
