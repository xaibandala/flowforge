import type { NodeDefinition, NodeExecutor } from '@flowforge/node-sdk';
import type {
  Clock,
  EngineEvent,
  EventPublisher,
  ExecutionRecord,
  ExecutionStatus,
  ExecutionStore,
  ExecutionUpdate,
  NodeRegistry,
  NodeState,
  NodeStatus,
  ResumeScheduler,
} from '../ports/index.js';

/**
 * In-memory adapters for engine tests (docs/engine/execution-engine.md §8). They behave like
 * the MySQL adapter: claims are atomic compare-and-set, and stored values are copies.
 */

export class InMemoryExecutionStore implements ExecutionStore {
  readonly executions = new Map<string, ExecutionRecord & { resumeAt?: Date; seq: number }>();
  readonly nodes = new Map<string, Map<string, NodeState>>();
  readonly cancelRequested = new Set<string>();

  add(
    execution: Omit<ExecutionRecord, 'activeMs' | 'status'> & {
      status?: ExecutionStatus;
      activeMs?: number;
    },
    nodeStates: NodeState[] = [],
  ): void {
    this.executions.set(execution.id, {
      status: 'QUEUED',
      activeMs: 0,
      ...clone(execution),
      seq: 0,
    });
    this.nodes.set(execution.id, new Map(nodeStates.map((state) => [state.nodeId, { ...state }])));
  }

  execution(id: string) {
    return this.executions.get(id)!;
  }

  node(executionId: string, nodeId: string): NodeState | undefined {
    return this.nodes.get(executionId)?.get(nodeId);
  }

  statuses(executionId: string): Record<string, NodeStatus> {
    return Object.fromEntries(
      [...this.nodes.get(executionId)!.values()].map((state) => [state.nodeId, state.status]),
    );
  }

  async claimExecution(id: string, from: readonly ExecutionStatus[]) {
    const execution = this.executions.get(id);
    if (!execution || !from.includes(execution.status)) return null;
    execution.status = 'RUNNING';
    return clone(execution);
  }

  async initNodes(executionId: string, nodeIds: readonly string[]) {
    const nodes = this.nodes.get(executionId)!;
    for (const nodeId of nodeIds)
      if (!nodes.has(nodeId)) nodes.set(nodeId, { nodeId, status: 'PENDING', attempt: 0 });
  }

  async loadNodeStates(executionId: string) {
    return new Map([...this.nodes.get(executionId)!].map(([id, state]) => [id, clone(state)]));
  }

  async claimNode(executionId: string, nodeId: string, from: readonly NodeStatus[]) {
    const state = this.nodes.get(executionId)?.get(nodeId);
    if (!state || !from.includes(state.status)) return false;
    state.status = 'RUNNING';
    return true;
  }

  async saveNode(executionId: string, state: NodeState) {
    this.nodes.get(executionId)!.set(state.nodeId, clone(state));
  }

  async updateExecution(executionId: string, update: ExecutionUpdate) {
    Object.assign(this.executions.get(executionId)!, clone(update));
  }

  async isCancelRequested(executionId: string) {
    return this.cancelRequested.has(executionId);
  }

  async nextSeq(executionId: string) {
    return ++this.executions.get(executionId)!.seq;
  }
}

export class RecordingEventPublisher implements EventPublisher {
  readonly events: EngineEvent[] = [];
  async publish(event: EngineEvent) {
    this.events.push(event);
  }
}

/**
 * A clock that never really waits. `delay` advances the fake time and resolves on the next
 * macrotask, so an executor that settles promptly beats its timeout and one that hangs loses.
 */
export class FakeClock implements Clock {
  readonly delays: number[] = [];
  constructor(private time = new Date('2026-01-01T00:00:00Z').getTime()) {}

  now() {
    return new Date(this.time);
  }

  advance(ms: number) {
    this.time += ms;
  }

  delay(ms: number, signal?: AbortSignal): Promise<void> {
    this.delays.push(ms);
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason as Error);
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        this.time += ms;
        resolve();
      }, 0);
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal!.reason as Error);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}

export class RecordingResumeScheduler implements ResumeScheduler {
  readonly scheduled: { executionId: string; resumeAt: Date }[] = [];
  async scheduleResume(executionId: string, resumeAt: Date) {
    this.scheduled.push({ executionId, resumeAt });
  }
}

export class InMemoryNodeRegistry implements NodeRegistry {
  constructor(
    private readonly definitions: readonly NodeDefinition[],
    private readonly executors: readonly NodeExecutor[],
  ) {}

  getDefinition(type: string) {
    return this.definitions.find((definition) => definition.type === type);
  }

  getExecutor(type: string) {
    return this.executors.find((executor) => executor.type === type);
  }
}

/** Deep copy that keeps Date objects, like reading a row back from the database. */
function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (Array.isArray(value)) return value.map(clone) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)])) as T;
  return value;
}
