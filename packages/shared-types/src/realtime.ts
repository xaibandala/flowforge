import type { ExecutionStatusName, NodeExecutionStatusName } from './executions.js';

/**
 * Socket.IO contract (api spec §4, execution-engine.md §6). Every event carries the
 * execution's `seq`; a client ignores events whose `seq` is not above what it has, so the
 * REST snapshot (E2 `eventSeq`) plus later events always give the current state (R11).
 */
export interface ExecutionUpdatedEvent {
  workspaceId: string;
  workflowId: string;
  executionId: string;
  status: ExecutionStatusName;
  seq: number;
  startedAt?: string;
  finishedAt?: string;
}

export interface NodeUpdatedEvent {
  executionId: string;
  nodeId: string;
  status: NodeExecutionStatusName;
  attempt: number;
  durationMs?: number;
  outputPreview?: string;
  seq: number;
}

export interface ExecutionLogEvent {
  executionId: string;
  nodeId?: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  seq: number;
  createdAt: string;
}

export interface ServerToClientEvents {
  'execution:updated': (event: ExecutionUpdatedEvent) => void;
  'node:updated': (event: NodeUpdatedEvent) => void;
  'execution:log': (event: ExecutionLogEvent) => void;
}

export type JoinAck = { ok: true; eventSeq?: number } | { ok: false; code: string };

export interface ClientToServerEvents {
  'workspace:join': (body: { workspaceId: string }, ack: (result: JoinAck) => void) => void;
  'execution:join': (
    body: { workspaceId: string; executionId: string },
    ack: (result: JoinAck) => void,
  ) => void;
  'execution:leave': (body: { executionId: string }) => void;
}

export const workspaceRoom = (workspaceId: string) => `workspace:${workspaceId}`;
export const executionRoom = (executionId: string) => `execution:${executionId}`;
