import type { ExecutionMode, LogLevel, NodeDefinition, NodeExecutor } from '@flowforge/node-sdk';
import type { WorkflowGraph } from '@flowforge/shared-types';

/**
 * Ports the engine depends on (ADR-0004). The worker implements them with Prisma,
 * Redis and BullMQ; tests use the in-memory adapters in `../testing`.
 */

export type ExecutionStatus =
  'PENDING' | 'QUEUED' | 'RUNNING' | 'WAITING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';

export type NodeStatus =
  'PENDING' | 'RUNNING' | 'WAITING' | 'SUCCESS' | 'FAILED' | 'SKIPPED' | 'CANCELLED';

export interface NodeFailure {
  code: string;
  message: string;
}

export interface NodeState {
  nodeId: string;
  status: NodeStatus;
  /** Number of the last attempt (0 before the first). */
  attempt: number;
  output?: unknown;
  /** Output handles this node activated. Set on SUCCESS, and on FAILED with continue/route. */
  branches?: string[];
  /** `$vars` additions from this node. */
  variables?: Record<string, unknown>;
  error?: NodeFailure;
  resumeState?: unknown;
  startedAt?: Date;
  finishedAt?: Date;
  /** Set when the state was copied from the original execution of a retry (§5.9). */
  copiedFrom?: string;
}

export interface ExecutionRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  mode: ExecutionMode;
  status: ExecutionStatus;
  /** The published version's graph, or the draft snapshot for test runs. */
  graph: WorkflowGraph;
  triggerNodeId: string;
  triggerData: unknown;
  startedAt?: Date;
  finishedAt?: Date;
  /** Running time used so far, not counting waits. */
  activeMs: number;
  error?: NodeFailure;
}

export interface ExecutionUpdate {
  status: ExecutionStatus;
  activeMs: number;
  startedAt?: Date;
  finishedAt?: Date;
  resumeAt?: Date;
  error?: NodeFailure;
}

export interface ExecutionStore {
  /** Atomically moves the execution from one of `from` to RUNNING. Null if not claimed. */
  claimExecution(
    executionId: string,
    from: readonly ExecutionStatus[],
  ): Promise<ExecutionRecord | null>;
  /** Creates PENDING rows for nodes that have none yet (idempotent). */
  initNodes(executionId: string, nodeIds: readonly string[]): Promise<void>;
  loadNodeStates(executionId: string): Promise<Map<string, NodeState>>;
  /** Atomically moves a node from one of `from` to RUNNING. */
  claimNode(executionId: string, nodeId: string, from: readonly NodeStatus[]): Promise<boolean>;
  saveNode(executionId: string, state: NodeState): Promise<void>;
  updateExecution(executionId: string, update: ExecutionUpdate): Promise<void>;
  isCancelRequested(executionId: string): Promise<boolean>;
  /** Next value of the execution's event sequence (`executions.event_seq`). */
  nextSeq(executionId: string): Promise<number>;
}

export type EngineEvent =
  | {
      type: 'execution:updated';
      executionId: string;
      status: ExecutionStatus;
      seq: number;
      startedAt?: Date;
      finishedAt?: Date;
    }
  | {
      type: 'node:updated';
      executionId: string;
      nodeId: string;
      status: NodeStatus;
      attempt: number;
      durationMs?: number;
      outputPreview?: string;
      seq: number;
    }
  | {
      type: 'execution:log';
      executionId: string;
      nodeId?: string;
      level: LogLevel;
      message: string;
      seq: number;
    };

/** Published only after the change it describes is saved (§6). */
export interface EventPublisher {
  publish(event: EngineEvent): Promise<void>;
}

export interface NodeRegistry {
  getDefinition(type: string): NodeDefinition | undefined;
  getExecutor(type: string): NodeExecutor | undefined;
}

export interface Clock {
  now(): Date;
  /** Resolves after `ms`, or rejects with the signal's reason when it aborts first. */
  delay(ms: number, signal?: AbortSignal): Promise<void>;
}

/** Schedules the resume job for a waiting execution (BullMQ delayed job in the worker). */
export interface ResumeScheduler {
  scheduleResume(executionId: string, resumeAt: Date): Promise<void>;
}
