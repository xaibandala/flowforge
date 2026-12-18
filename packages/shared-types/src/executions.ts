import { z } from 'zod';
import type { WorkflowGraph } from './graph.js';

export const executionModeSchema = z.enum(['MANUAL', 'TEST', 'WEBHOOK', 'SCHEDULE', 'RETRY']);
export type ExecutionModeName = z.infer<typeof executionModeSchema>;
export const executionStatusSchema = z.enum([
  'PENDING',
  'QUEUED',
  'RUNNING',
  'WAITING',
  'SUCCESS',
  'FAILED',
  'CANCELLED',
]);
export type ExecutionStatusName = z.infer<typeof executionStatusSchema>;
export const nodeExecutionStatusSchema = z.enum([
  'PENDING',
  'RUNNING',
  'WAITING',
  'SUCCESS',
  'FAILED',
  'SKIPPED',
  'CANCELLED',
]);
export type NodeExecutionStatusName = z.infer<typeof nodeExecutionStatusSchema>;
export const logLevelSchema = z.enum(['DEBUG', 'INFO', 'WARN', 'ERROR']);

/** Statuses after which an execution never changes again. */
export const FINISHED_EXECUTION_STATUSES: readonly ExecutionStatusName[] = [
  'SUCCESS',
  'FAILED',
  'CANCELLED',
];

/** Largest manual input accepted by F13 (schema doc §8.1). */
export const MAX_TRIGGER_DATA_BYTES = 256 * 1024;

/** UTF-8 size of a string, without TextEncoder (this package has no DOM or Node types). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** F13 `POST {ws}/workflows/:workflowId/execute`. */
export const executeWorkflowSchema = z
  .object({
    mode: z.enum(['MANUAL', 'TEST']),
    triggerNodeId: z.string().min(1).max(64).optional(),
    input: z.json().optional(),
    expectedRevision: z.number().int().positive().optional(),
  })
  .refine((body) => body.mode !== 'TEST' || body.expectedRevision !== undefined, {
    message: 'A test run needs expectedRevision',
    path: ['expectedRevision'],
  })
  .refine(
    (body) =>
      body.input === undefined || utf8Length(JSON.stringify(body.input)) <= MAX_TRIGGER_DATA_BYTES,
    { message: 'Input is larger than 256 KB', path: ['input'] },
  );
export type ExecuteWorkflowRequest = z.infer<typeof executeWorkflowSchema>;

const repeatable = <T extends z.ZodType>(item: T) =>
  z
    .preprocess(
      (value) => (value === undefined || Array.isArray(value) ? value : [value]),
      z.array(item),
    )
    .optional();

/** Cursor query (api spec §1.3). */
export const cursorPaginationQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** E1 `GET {ws}/executions`. */
export const listExecutionsQuerySchema = cursorPaginationQuerySchema.extend({
  workflowId: z.uuid().optional(),
  status: repeatable(executionStatusSchema),
  mode: repeatable(executionModeSchema),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});
export type ListExecutionsQuery = z.infer<typeof listExecutionsQuerySchema>;

/** E4 `GET {ws}/executions/:executionId/logs`. */
export const listExecutionLogsQuerySchema = cursorPaginationQuerySchema.extend({
  nodeId: z.string().max(64).optional(),
  level: logLevelSchema.optional(),
});
export type ListExecutionLogsQuery = z.infer<typeof listExecutionLogsQuerySchema>;

export interface CursorPage<T> {
  data: T[];
  meta: { nextCursor: string | null; hasMore: boolean };
}

export interface NodeFailureDto {
  code: string;
  message: string;
}

export interface ExecutionSummary {
  id: string;
  workflow: { id: string; name: string };
  versionNumber: number | null;
  mode: ExecutionModeName;
  status: ExecutionStatusName;
  triggerNodeId: string;
  triggeredBy: { id: string; name: string } | null;
  retryOfId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  queuedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  createdAt: string;
}

export interface NodeExecutionSummary {
  nodeId: string;
  nodeType: string;
  status: NodeExecutionStatusName;
  attempt: number;
  outputBranch: string | null;
  /** First 2 KB of the output as JSON text. */
  outputPreview: string | null;
  outputTruncated: boolean;
  error: NodeFailureDto | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
}

/** E2 response. */
export interface ExecutionDetails extends ExecutionSummary {
  graph: WorkflowGraph;
  triggerData: unknown;
  eventSeq: number;
  resumeAt: string | null;
  cancelRequestedAt: string | null;
  nodes: NodeExecutionSummary[];
}

/** E3 response. */
export interface NodeExecutionDetails extends Omit<NodeExecutionSummary, 'outputPreview'> {
  input: unknown;
  output: unknown;
  branches: string[];
  copiedFromId: string | null;
}

export interface ExecutionLogItem {
  id: string;
  nodeId: string | null;
  level: z.infer<typeof logLevelSchema>;
  message: string;
  data: unknown;
  createdAt: string;
}

/** S1 `GET {ws}/stats`. */
export const statsQuerySchema = z.object({
  range: z.enum(['24h', '7d', '30d']).default('7d'),
});
export type StatsQuery = z.infer<typeof statsQuerySchema>;

export interface WorkspaceStats {
  range: StatsQuery['range'];
  totals: {
    executions: number;
    success: number;
    failed: number;
    cancelled: number;
    /** SUCCESS / (SUCCESS + FAILED + CANCELLED); null before anything finished. */
    successRate: number | null;
  };
  /** One entry per UTC day in the range, oldest first, days without runs included. */
  byDay: { date: string; success: number; failed: number }[];
  avgDurationMs: number | null;
  activeWorkflows: number;
  topFailingWorkflows: { workflowId: string; name: string; failures: number }[];
  /** Whole system, for awareness only. */
  queue: { waiting: number; active: number; delayed: number };
}
