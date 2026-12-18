import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { type Env, QUEUE_NAMES, type TriggerJob } from '@flowforge/server-common';
import { type Job, type Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { WORKER_TIMINGS, type WorkerTimings } from '../executions/execution.processor.js';
import { ENV } from '../infrastructure.module.js';
import { TRIGGERS_QUEUE } from './queue.provider.js';
import { RECONCILE_SCHEDULER_ID, ScheduleService } from './schedule.service.js';

/**
 * When an occurrence was due. BullMQ names occurrence jobs `repeat:{schedulerId}:{millis}`,
 * so every delivery of one occurrence yields the same time, and so the same dedupe key.
 */
export function occurrenceTime(job: Pick<Job, 'id' | 'opts' | 'timestamp'>): Date {
  const fromId = Number(job.id?.split(':').at(-1));
  if (Number.isSafeInteger(fromId) && fromId > 0) return new Date(fromId);
  const prev = (job.opts as { prevMillis?: number }).prevMillis;
  return new Date(prev ?? job.timestamp);
}

/** Consumes the `triggers` queue (system architecture §4). */
@Injectable()
export class ScheduleProcessor implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('ScheduleProcessor');
  private worker?: Worker;

  constructor(
    @Inject(Redis) private readonly redis: Redis,
    @Inject(TRIGGERS_QUEUE) private readonly queue: Queue<TriggerJob>,
    @Inject(ScheduleService) private readonly schedules: ScheduleService,
    @Inject(WORKER_TIMINGS) private readonly timings: WorkerTimings,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Repair at startup, then periodically (R12).
    await this.schedules.reconcile();
    await this.queue.upsertJobScheduler(
      RECONCILE_SCHEDULER_ID,
      { every: this.timings.reconcileEveryMs },
      { name: 'reconcile', opts: { removeOnComplete: 100, removeOnFail: 100 } },
    );
    this.worker = new Worker<TriggerJob>(QUEUE_NAMES.triggers, (job) => this.process(job), {
      connection: this.redis,
      prefix: this.env.QUEUE_PREFIX,
      concurrency: 5,
    });
    this.worker.on('failed', (job, error) =>
      this.logger.warn({ jobId: job?.id, error: error.message }, 'Trigger job failed'),
    );
  }

  async process(job: Job<TriggerJob>): Promise<unknown> {
    if (job.name === 'reconcile') return this.schedules.reconcile();
    return this.schedules.fire(job.data.scheduledTriggerId, occurrenceTime(job));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
  }
}
