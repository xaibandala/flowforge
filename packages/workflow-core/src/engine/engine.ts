import {
  type CredentialResolver,
  type LogLevel,
  type Mailer,
  NodeError,
  type SafeHttpClient,
} from '@flowforge/node-sdk';
import type { WorkflowGraph } from '@flowforge/shared-types';
import { ExpressionError, resolveConfig } from '../expressions/evaluator.js';
import type {
  Clock,
  EventPublisher,
  ExecutionRecord,
  ExecutionStatus,
  ExecutionStore,
  NodeFailure,
  NodeRegistry,
  NodeState,
  NodeStatus,
  ResumeScheduler,
} from '../ports/index.js';
import { type ExecutionPlan, PlanError, planExecution } from './planner.js';

type GraphNode = WorkflowGraph['nodes'][number];
type GraphEdge = WorkflowGraph['edges'][number];

/** Limits from docs/engine/execution-engine.md §5.5. */
export const ENGINE_LIMITS = {
  defaultTimeoutMs: 30_000,
  maxTimeoutMs: 5 * 60_000,
  maxAttempts: 5,
  defaultBackoffMs: 1_000,
  maxBackoffMs: 60_000,
  maxActiveMs: 60 * 60_000,
  outputPreviewBytes: 2_048,
} as const;

export interface EngineDependencies {
  store: ExecutionStore;
  events: EventPublisher;
  registry: NodeRegistry;
  clock: Clock;
  scheduler: ResumeScheduler;
  /** 0..1, used for retry backoff jitter. Defaults to Math.random. */
  random?: () => number;
  /** SSRF-safe HTTP client given to nodes (the worker's adapter). */
  http?: SafeHttpClient;
  /**
   * Builds a resolver for a node's credential bindings (slot → credential ID). The worker's
   * resolver checks the credential belongs to the execution's workspace and registers its
   * values for redaction (R7).
   */
  credentials?: (bindings: Record<string, string>, executionId: string) => CredentialResolver;
  /** Mail transport for Send Email. */
  mailer?: Mailer;
}

const unavailableHttp: SafeHttpClient = {
  request: () =>
    Promise.reject(new NodeError('HTTP_UNAVAILABLE', 'HTTP requests are not available here.')),
};
/** Without a credential store: empty slots resolve to null, bound ones fail. */
const unavailableCredentials = (bindings: Record<string, string>): CredentialResolver => ({
  get: (slot) =>
    bindings[slot]
      ? Promise.reject(
          new NodeError('CREDENTIALS_UNAVAILABLE', 'Credentials are not available here.'),
        )
      : Promise.resolve(null),
});

const unavailableMailer: Mailer = {
  send: () =>
    Promise.reject(new NodeError('MAIL_UNAVAILABLE', 'Sending email is not available here.')),
};

const FINISHED = new Set<NodeStatus>(['SUCCESS', 'FAILED', 'SKIPPED', 'CANCELLED']);

type Attempt =
  | { kind: 'success'; output: unknown; branches: string[]; variables?: Record<string, unknown> }
  | { kind: 'wait'; resumeAt: Date; state?: unknown }
  | { kind: 'error'; error: NodeFailure }
  | { kind: 'cancelled' };

class CancelledError extends Error {}

function clamp(value: number | undefined, fallback: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value ?? fallback));
}

function toFailure(error: unknown): NodeFailure & { retryable: boolean } {
  if (error instanceof NodeError)
    return { code: error.code, message: error.message, retryable: error.retryable };
  if (error instanceof ExpressionError)
    return { code: 'EXPRESSION_ERROR', message: error.message, retryable: false };
  return {
    code: 'NODE_ERROR',
    message: error instanceof Error ? error.message : String(error),
    retryable: false,
  };
}

function preview(output: unknown): string | undefined {
  if (output === undefined) return undefined;
  const text = JSON.stringify(output) ?? '';
  return text.length > ENGINE_LIMITS.outputPreviewBytes
    ? text.slice(0, ENGINE_LIMITS.outputPreviewBytes)
    : text;
}

/**
 * The framework-free execution engine (docs/engine/execution-engine.md §5). `run` can stop at
 * any point (crash, wait, cancel) and be called again: finished nodes never run twice.
 */
export class WorkflowEngine {
  private readonly random: () => number;

  constructor(private readonly deps: EngineDependencies) {
    this.random = deps.random ?? Math.random;
  }

  /** Runs or resumes an execution. Returns its status, or null if it could not be claimed. */
  async run(
    executionId: string,
    options: {
      signal?: AbortSignal;
      /**
       * Also claim an execution left RUNNING by a worker that died (ADR-0002, ADR-0006). Only
       * for a redelivered job or reconciliation, when no other worker can still hold it.
       */
      recover?: boolean;
    } = {},
  ): Promise<ExecutionStatus | null> {
    const { store, clock } = this.deps;
    const execution = await store.claimExecution(
      executionId,
      options.recover ? ['QUEUED', 'WAITING', 'RUNNING'] : ['QUEUED', 'WAITING'],
    );
    if (!execution) return null;
    return new ExecutionRun(this.deps, this.random, execution, clock.now(), options.signal).run();
  }
}

class ExecutionRun {
  private states = new Map<string, NodeState>();
  private plan!: ExecutionPlan;
  private readonly startedAt: Date;

  constructor(
    private readonly deps: EngineDependencies,
    private readonly random: () => number,
    private readonly execution: ExecutionRecord,
    private readonly claimedAt: Date,
    private readonly signal: AbortSignal | undefined,
  ) {
    this.startedAt = execution.startedAt ?? claimedAt;
  }

  private get id() {
    return this.execution.id;
  }

  private activeMs(): number {
    return this.execution.activeMs + (this.deps.clock.now().getTime() - this.claimedAt.getTime());
  }

  async run(): Promise<ExecutionStatus> {
    const { store } = this.deps;
    await this.updateExecution('RUNNING', { startedAt: this.startedAt });
    try {
      this.plan = planExecution(this.execution.graph, this.execution.triggerNodeId);
    } catch (error) {
      if (!(error instanceof PlanError)) throw error;
      return this.updateExecution('FAILED', {
        error: { code: 'INVALID_WORKFLOW', message: error.message },
      });
    }
    await store.initNodes(
      this.id,
      this.plan.order.map((node) => node.id),
    );
    this.states = await store.loadNodeStates(this.id);

    for (const node of this.plan.order) {
      const state = this.states.get(node.id)!;
      if (FINISHED.has(state.status)) continue;
      if (this.signal?.aborted || (await store.isCancelRequested(this.id))) return this.cancel();
      if (this.activeMs() > ENGINE_LIMITS.maxActiveMs)
        return this.fail(
          { code: 'EXECUTION_TIMEOUT', message: 'The execution ran longer than 1 hour.' },
          node,
        );

      const isTrigger = node.id === this.execution.triggerNodeId;
      const active = isTrigger ? [] : this.activeEdges(node);
      if (!isTrigger && !active.length) {
        await this.saveNode({ ...state, status: 'SKIPPED', finishedAt: this.deps.clock.now() });
        continue;
      }
      // RUNNING is included: a node left RUNNING by a crashed worker runs again (§5.2).
      if (!(await store.claimNode(this.id, node.id, ['PENDING', 'WAITING', 'RUNNING']))) continue;
      // Saved (with its attempt number) before each attempt, in runNode.
      const running: NodeState = { ...state, status: 'RUNNING', startedAt: this.deps.clock.now() };
      this.states.set(node.id, running);

      const outcome = await this.runNode(node, active, running);
      const finishedAt = this.deps.clock.now();
      switch (outcome.kind) {
        case 'success':
          await this.saveNode({
            ...running,
            status: 'SUCCESS',
            output: outcome.output,
            branches: outcome.branches,
            variables: outcome.variables,
            resumeState: undefined,
            finishedAt,
          });
          break;
        case 'wait': {
          await this.saveNode({ ...running, status: 'WAITING', resumeState: outcome.state });
          await this.updateExecution('WAITING', { resumeAt: outcome.resumeAt });
          await this.deps.scheduler.scheduleResume(this.id, outcome.resumeAt);
          return 'WAITING';
        }
        case 'cancelled':
          await this.saveNode({ ...running, status: 'CANCELLED', finishedAt });
          return this.cancel();
        case 'error': {
          const onError = node.settings.onError ?? 'fail';
          const failed: NodeState = {
            ...running,
            status: 'FAILED',
            error: outcome.error,
            finishedAt,
          };
          if (onError === 'fail') {
            await this.saveNode(failed);
            return this.fail(outcome.error);
          }
          const input = this.buildInput(node, active).value;
          await this.saveNode({
            ...failed,
            branches: onError === 'route' ? ['error'] : ['main'],
            output:
              onError === 'route' ? { error: outcome.error, input } : { error: outcome.error },
          });
        }
      }
    }
    return this.updateExecution('SUCCESS', {});
  }

  /** Edges into `node` whose source activated that handle (§5.3). */
  private activeEdges(node: GraphNode): GraphEdge[] {
    return this.plan.edges.filter(
      (edge) =>
        edge.target === node.id &&
        (this.states.get(edge.source)?.branches ?? []).includes(edge.sourceHandle),
    );
  }

  private buildInput(
    node: GraphNode,
    active: GraphEdge[],
  ): { value: unknown; error?: NodeFailure } {
    if (node.id === this.execution.triggerNodeId) return { value: this.execution.triggerData };
    const definition = this.deps.registry.getDefinition(node.type);
    if (definition && definition.inputs.length > 1) {
      const inputs: Record<string, unknown> = {};
      for (const edge of active) inputs[edge.targetHandle] = this.states.get(edge.source)?.output;
      return { value: inputs };
    }
    const value = this.states.get(active[0]!.source)?.output;
    if (active.length > 1)
      return {
        value,
        error: {
          code: 'MULTIPLE_ACTIVE_INPUTS',
          message: `"${node.name}" received ${active.length} active inputs. Use a Merge node to combine branches.`,
        },
      };
    return { value };
  }

  private expressionContext(input: unknown): Record<string, unknown> {
    const $node: Record<string, { output: unknown }> = {};
    const $vars: Record<string, unknown> = {};
    for (const planned of this.plan.order) {
      const state = this.states.get(planned.id);
      if (!state?.branches) continue;
      $node[planned.name] = { output: state.output };
      Object.assign($vars, state.variables);
    }
    return {
      $trigger: this.states.get(this.execution.triggerNodeId)?.output,
      $input: input,
      $node,
      $vars,
      $execution: {
        id: this.id,
        mode: this.execution.mode,
        startedAt: this.startedAt.toISOString(),
      },
      $workflow: { id: this.execution.workflowId, name: this.execution.workflowName },
    };
  }

  private async runNode(node: GraphNode, active: GraphEdge[], state: NodeState): Promise<Attempt> {
    const { registry, clock } = this.deps;
    const definition = registry.getDefinition(node.type);
    const executor = registry.getExecutor(node.type);
    const unavailable = (): Attempt => ({
      kind: 'error',
      error: { code: 'NODE_TYPE_UNAVAILABLE', message: `Node type "${node.type}" cannot run.` },
    });
    if (!definition || !executor) return unavailable();

    const input = this.buildInput(node, active);
    if (input.error) return { kind: 'error', error: input.error };

    let config: unknown;
    try {
      config = resolveConfig(node.config, this.expressionContext(input.value));
    } catch (error) {
      return { kind: 'error', error: toFailure(error) };
    }
    const parsed = definition.configSchema.safeParse(config);
    if (!parsed.success)
      return {
        kind: 'error',
        error: {
          code: 'INVALID_CONFIG',
          message: parsed.error.issues
            .map((issue) => `${issue.path.join('.') || 'config'}: ${issue.message}`)
            .join('; '),
        },
      };

    const maxAttempts = clamp(node.settings.retry?.maxAttempts, 1, 1, ENGINE_LIMITS.maxAttempts);
    const backoffMs = clamp(
      node.settings.retry?.backoffMs,
      ENGINE_LIMITS.defaultBackoffMs,
      0,
      ENGINE_LIMITS.maxBackoffMs,
    );
    const timeoutMs = clamp(
      node.settings.timeoutMs,
      ENGINE_LIMITS.defaultTimeoutMs,
      1,
      ENGINE_LIMITS.maxTimeoutMs,
    );

    for (let attempt = 1; ; attempt++) {
      // Persist the attempt first, so a crash mid-attempt still counts it.
      state.attempt += 1;
      await this.saveNode({ ...state });
      const controller = new AbortController();
      const onCancel = () => controller.abort(new CancelledError());
      this.signal?.addEventListener('abort', onCancel, { once: true });
      if (this.signal?.aborted) onCancel();
      const logs: Promise<void>[] = [];
      const log = (level: LogLevel) => (message: string) => {
        logs.push(this.log(level, message, node.id));
      };
      const timeout = clock.delay(timeoutMs, controller.signal).then(() => {
        throw new NodeError(
          'NODE_TIMEOUT',
          `The node did not finish within ${timeoutMs} ms.`,
          true,
        );
      });
      timeout.catch(() => undefined);

      let failure: ReturnType<typeof toFailure>;
      try {
        const result = await Promise.race([
          executor.execute({
            config: parsed.data,
            input: input.value,
            signal: controller.signal,
            log: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') },
            execution: {
              id: this.id,
              workflowId: this.execution.workflowId,
              mode: this.execution.mode,
            },
            http: this.deps.http ?? unavailableHttp,
            credentials:
              this.deps.credentials?.(node.credentials, this.id) ??
              unavailableCredentials(node.credentials),
            mailer: this.deps.mailer ?? unavailableMailer,
            connectedInputs: [
              ...new Set(
                this.plan.edges
                  .filter((edge) => edge.target === node.id)
                  .map((edge) => edge.targetHandle),
              ),
            ],
            resumeState: state.resumeState,
          }),
          timeout,
        ]);
        await Promise.all(logs);
        return result.kind === 'success'
          ? {
              kind: 'success',
              output: result.output,
              branches: result.branches ?? ['main'],
              variables: result.variables,
            }
          : { kind: 'wait', resumeAt: result.resumeAt, state: result.state };
      } catch (error) {
        await Promise.all(logs);
        if (this.signal?.aborted) return { kind: 'cancelled' };
        failure = toFailure(error);
      } finally {
        controller.abort();
        this.signal?.removeEventListener('abort', onCancel);
      }

      if (!failure.retryable || attempt >= maxAttempts)
        return { kind: 'error', error: { code: failure.code, message: failure.message } };
      const wait = Math.round(backoffMs * 2 ** (attempt - 1) * (1 + this.random() * 0.2));
      await this.log(
        'warn',
        `Attempt ${attempt} of ${maxAttempts} failed (${failure.code}: ${failure.message}). Retrying in ${wait} ms.`,
        node.id,
      );
      try {
        await clock.delay(wait, this.signal);
      } catch {
        return { kind: 'cancelled' };
      }
    }
  }

  private async saveNode(state: NodeState): Promise<void> {
    await this.deps.store.saveNode(this.id, state);
    this.states.set(state.nodeId, state);
    await this.emitNode(state);
  }

  private async emitNode(state: NodeState): Promise<void> {
    const { startedAt, finishedAt } = state;
    await this.deps.events.publish({
      type: 'node:updated',
      executionId: this.id,
      nodeId: state.nodeId,
      status: state.status,
      attempt: state.attempt,
      durationMs: startedAt && finishedAt ? finishedAt.getTime() - startedAt.getTime() : undefined,
      outputPreview: preview(state.output),
      seq: await this.deps.store.nextSeq(this.id),
    });
  }

  private async log(level: LogLevel, message: string, nodeId?: string): Promise<void> {
    await this.deps.events.publish({
      type: 'execution:log',
      executionId: this.id,
      nodeId,
      level,
      message,
      seq: await this.deps.store.nextSeq(this.id),
    });
  }

  private async updateExecution(
    status: ExecutionStatus,
    fields: { startedAt?: Date; resumeAt?: Date; error?: NodeFailure },
  ): Promise<ExecutionStatus> {
    const finished = status === 'SUCCESS' || status === 'FAILED' || status === 'CANCELLED';
    const finishedAt = finished ? this.deps.clock.now() : undefined;
    await this.deps.store.updateExecution(this.id, {
      status,
      activeMs: this.activeMs(),
      ...fields,
      finishedAt,
    });
    await this.deps.events.publish({
      type: 'execution:updated',
      executionId: this.id,
      status,
      seq: await this.deps.store.nextSeq(this.id),
      startedAt: this.startedAt,
      finishedAt,
    });
    return status;
  }

  /** Ends the execution as FAILED; nodes that did not run are SKIPPED (§5.6). */
  private async fail(error: NodeFailure, current?: GraphNode): Promise<ExecutionStatus> {
    for (const node of this.plan.order) {
      const state = this.states.get(node.id)!;
      if (FINISHED.has(state.status)) continue;
      await this.saveNode({
        ...state,
        status: node === current ? 'FAILED' : 'SKIPPED',
        ...(node === current ? { error } : {}),
        finishedAt: this.deps.clock.now(),
      });
    }
    return this.updateExecution('FAILED', { error });
  }

  /** Ends the execution as CANCELLED, with every unfinished node CANCELLED (§5.8). */
  private async cancel(): Promise<ExecutionStatus> {
    for (const node of this.plan.order) {
      const state = this.states.get(node.id)!;
      if (!FINISHED.has(state.status))
        await this.saveNode({ ...state, status: 'CANCELLED', finishedAt: this.deps.clock.now() });
    }
    return this.updateExecution('CANCELLED', {});
  }
}

/**
 * Starting node states for a retry of a failed execution (§5.9). Only SUCCESS nodes are
 * copied: the run loop recomputes skips from the copied outputs, so nodes skipped only
 * because the original failed are run this time.
 */
export function createRetryStates(
  originalExecutionId: string,
  original: Iterable<NodeState>,
): NodeState[] {
  return [...original].map((state) =>
    state.status === 'SUCCESS'
      ? { ...state, copiedFrom: `${originalExecutionId}:${state.nodeId}` }
      : { nodeId: state.nodeId, status: 'PENDING', attempt: 0 },
  );
}
