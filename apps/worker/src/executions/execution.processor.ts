import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import {
  CANCEL_CHANNEL,
  type Env,
  EXECUTION_LOCK_MS,
  type ExecutionJob,
  QUEUE_NAMES,
} from '@flowforge/server-common';
import type { WorkflowEngine } from '@flowforge/workflow-core';
import { type Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { ENV } from '../infrastructure.module.js';

export const WORKFLOW_ENGINE = Symbol('WORKFLOW_ENGINE');
export const WORKER_TIMINGS = Symbol('WORKER_TIMINGS');

/** Queue timings; tests shorten them. */
export interface WorkerTimings {
  lockDurationMs: number;
  stalledIntervalMs: number;
  reconcileEveryMs: number;
  /** A QUEUED execution older than this without a job is requeued. */
  queuedGraceMs: number;
}

export const DEFAULT_TIMINGS: WorkerTimings = {
  lockDurationMs: EXECUTION_LOCK_MS,
  stalledIntervalMs: 30_000,
  reconcileEveryMs: 60_000,
  queuedGraceMs: 30_000,
};

/**
 * Consumes the `executions` queue and runs the engine. A job that is redelivered (stalled
 * after a crash, or retried after an error) recovers an execution left RUNNING.
 */
@Injectable()
export class ExecutionProcessor implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Executions');
  private readonly running = new Map<string, AbortController>();
  private worker?: Worker<ExecutionJob>;
  private subscriber?: Redis;

  constructor(
    @Inject(WORKFLOW_ENGINE) private readonly engine: WorkflowEngine,
    @Inject(Redis) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    @Inject(WORKER_TIMINGS) private readonly timings: WorkerTimings,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.subscriber = this.redis.duplicate();
    this.subscriber.on('message', (_channel, executionId: string) =>
      this.running.get(executionId)?.abort(new Error('Cancelled by a user')),
    );
    await this.subscriber.subscribe(CANCEL_CHANNEL);

    this.worker = new Worker<ExecutionJob>(QUEUE_NAMES.executions, (job) => this.process(job), {
      connection: this.redis,
      prefix: this.env.QUEUE_PREFIX,
      concurrency: this.env.WORKER_CONCURRENCY,
      lockDuration: this.timings.lockDurationMs,
      stalledInterval: this.timings.stalledIntervalMs,
      maxStalledCount: 3,
    });
    this.worker.on('failed', (job, error) =>
      this.logger.warn({ jobId: job?.id, error: error.message }, 'Execution job failed'),
    );
  }

  async process(job: Job<ExecutionJob>): Promise<string | null> {
    const { executionId } = job.data;
    const controller = new AbortController();
    this.running.set(executionId, controller);
    try {
      const recover = job.data.recover === true || job.attemptsStarted > 1;
      return await this.engine.run(executionId, { signal: controller.signal, recover });
    } finally {
      this.running.delete(executionId);
    }
  }

  /** Execution IDs this worker is running now (used by reconciliation). */
  runningExecutions(): string[] {
    return [...this.running.keys()];
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.subscriber?.quit().catch(() => undefined);
  }
}
