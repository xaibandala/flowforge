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

export interface NodeContext<TConfig = unknown> {
  config: TConfig;
  input: unknown;
  signal: AbortSignal;
  log: { info(message: string): void; error(message: string): void };
  execution: { id: string; workflowId: string; mode: 'MANUAL' | 'TEST' | 'TRIGGER' };
}

export type NodeResult =
  | { kind: 'success'; output: unknown; branches?: string[] }
  | { kind: 'wait'; resumeAt: Date; state?: unknown };

export interface NodeExecutor<TConfig = unknown> {
  type: string;
  execute(context: NodeContext<TConfig>): Promise<NodeResult>;
}
