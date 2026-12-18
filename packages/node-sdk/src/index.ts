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
  credentialSlots?: readonly CredentialSlot[];
}

/** A credential a node can use; any of `types` fits (e.g. HTTP Basic or Bearer). */
export interface CredentialSlot {
  name: string;
  label: string;
  types: readonly string[];
  required: boolean;
}

export type ExecutionMode = 'MANUAL' | 'TEST' | 'WEBHOOK' | 'SCHEDULE' | 'RETRY';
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
  /** SSRF-protected HTTP client (risk R5). The only way a node may make HTTP calls. */
  http: SafeHttpClient;
  /** Decrypts the credentials bound to this node's slots on demand (Phase 12, R7). */
  credentials: CredentialResolver;
  /** Mail transport (Send Email). */
  mailer: Mailer;
  /** Input handles that have an edge, active or not (Merge `requireAll`). */
  connectedInputs: readonly string[];
  /** Set when a waiting node is resumed. */
  resumeState?: unknown;
}

export interface HttpRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  /** Per-request limit; the client also has its own maximum. */
  timeoutMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
}

export interface HttpResponse {
  status: number;
  /** Lower-case header names. */
  headers: Record<string, string>;
  body: string;
  /** Final URL after redirects. */
  url: string;
}

/**
 * Rejects private, loopback and link-local destinations (also after DNS and on every
 * redirect) and enforces time and size limits. Failures are NodeErrors: `SSRF_BLOCKED`,
 * `INVALID_URL`, `HTTP_TIMEOUT`, `RESPONSE_TOO_LARGE`, `TOO_MANY_REDIRECTS`, `NETWORK_ERROR`.
 */
export interface SafeHttpClient {
  request(request: HttpRequest): Promise<HttpResponse>;
}

export interface CredentialResolver {
  /**
   * Decrypted fields of the credential bound to `slot`, or null when the slot is empty.
   * Throws a NodeError when the credential is missing or of the wrong type.
   */
  get(slot: string): Promise<{ type: string; data: Record<string, string> } | null>;
}

/** Sends mail with an SMTP credential (Send Email node). The worker's adapter uses nodemailer. */
export interface Mailer {
  send(
    smtp: Record<string, string>,
    message: {
      from: string;
      to: string[];
      cc?: string[];
      bcc?: string[];
      replyTo?: string;
      subject: string;
      text?: string;
      html?: string;
    },
    signal: AbortSignal,
  ): Promise<{ messageId: string; accepted: string[]; rejected: string[] }>;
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
