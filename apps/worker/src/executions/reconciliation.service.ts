import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PrismaClient } from '@flowforge/database';
import { type ExecutionJob, executionJobId, QUEUE_NAMES } from '@flowforge/server-common';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { type Env } from '@flowforge/server-common';
import { ENV } from '../infrastructure.module.js';
import { RetentionService } from '../maintenance/retention.service.js';
import { EXECUTIONS_QUEUE } from './queue.provider.js';
import { WORKER_TIMINGS, type WorkerTimings } from './execution.processor.js';

export interface ReconcileResult {
  queued: string[];
  resumed: string[];
  recovered: string[];
}

/**
 * Redis is rebuildable; MySQL is the truth (ADR-0002, R4). Every few minutes this finds
 * executions that should be on the queue but are not, and queues them again:
 * QUEUED with no job, WAITING past `resumeAt`, and RUNNING with no live worker.
 * Queuing twice is harmless: the engine's conditional claim lets only one job run it.
 */
@Injectable()
export class ReconciliationService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Reconciliation');
  private worker?: Worker;
  private maintenance?: Queue;

  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(Redis) private readonly redis: Redis,
    @Inject(EXECUTIONS_QUEUE) private readonly queue: Queue<ExecutionJob>,
    @Inject(WORKER_TIMINGS) private readonly timings: WorkerTimings,
    @Inject(ENV) private readonly env: Env,
    @Inject(RetentionService) private readonly retention: RetentionService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.maintenance = new Queue(QUEUE_NAMES.maintenance, {
      connection: this.redis,
      prefix: this.env.QUEUE_PREFIX,
    });
    await this.maintenance.upsertJobScheduler(
      'reconcile',
      { every: this.timings.reconcileEveryMs },
      { name: 'reconcile', opts: { removeOnComplete: 100, removeOnFail: 100 } },
    );
    // Retention cleanup (R9), nightly at 03:00 UTC.
    await this.maintenance.upsertJobScheduler(
      'retention',
      { pattern: '0 3 * * *', tz: 'UTC' },
      { name: 'retention', opts: { removeOnComplete: 30, removeOnFail: 30 } },
    );
    this.worker = new Worker(
      QUEUE_NAMES.maintenance,
      (job) => (job.name === 'retention' ? this.retention.cleanup() : this.reconcile()),
      {
        connection: this.redis,
        prefix: this.env.QUEUE_PREFIX,
        concurrency: 1,
      },
    );
  }

  async reconcile(now = new Date()): Promise<ReconcileResult> {
    const result: ReconcileResult = { queued: [], resumed: [], recovered: [] };
    const stale = (ms: number) => new Date(now.getTime() - ms);

    // 1. QUEUED but the job is gone (Redis lost it, or the add failed after the insert).
    const queued = await this.prisma.execution.findMany({
      where: { status: 'QUEUED', createdAt: { lt: stale(this.timings.queuedGraceMs) } },
      select: { id: true, priority: true },
      take: 500,
    });
    for (const execution of queued) {
      const job = await this.queue.getJob(executionJobId(execution.id));
      const state = await job?.getState();
      if (state && state !== 'completed' && state !== 'failed' && state !== 'unknown') continue;
      await job?.remove().catch(() => undefined);
      await this.queue.add(
        'run',
        { executionId: execution.id },
        { jobId: executionJobId(execution.id), priority: execution.priority },
      );
      result.queued.push(execution.id);
    }

    // 2. WAITING past resumeAt: the delayed resume job was lost.
    const waiting = await this.prisma.execution.findMany({
      where: { status: 'WAITING', resumeAt: { lt: stale(this.timings.queuedGraceMs) } },
      select: { id: true, resumeAt: true },
      take: 500,
    });
    for (const execution of waiting) {
      await this.queue.add(
        'resume',
        { executionId: execution.id },
        { jobId: `exec-${execution.id}-reconcile-${execution.resumeAt!.getTime()}`, priority: 1 },
      );
      result.resumed.push(execution.id);
    }

    // 3. RUNNING with no progress for longer than a job lock and no active job: the worker died.
    const stuck = await this.prisma.execution.findMany({
      where: { status: 'RUNNING', updatedAt: { lt: stale(this.timings.lockDurationMs) } },
      select: { id: true, updatedAt: true },
      take: 500,
    });
    if (stuck.length) {
      const active = new Set((await this.queue.getActive()).map((job) => job.data.executionId));
      for (const execution of stuck) {
        if (active.has(execution.id)) continue;
        await this.queue.add(
          'recover',
          { executionId: execution.id, recover: true },
          { jobId: `exec-${execution.id}-recover-${execution.updatedAt.getTime()}`, priority: 1 },
        );
        result.recovered.push(execution.id);
      }
    }

    const total = result.queued.length + result.resumed.length + result.recovered.length;
    if (total) this.logger.warn(result, 'Requeued executions');
    return result;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.maintenance?.close();
  }
}
