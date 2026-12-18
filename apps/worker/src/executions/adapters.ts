import type { PrismaClient } from '@flowforge/database';
import { EVENTS_CHANNEL, type ExecutionJob, resumeJobId } from '@flowforge/server-common';
import type { Clock, EngineEvent, EventPublisher, ResumeScheduler } from '@flowforge/workflow-core';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

/** Maximum log rows per execution (schema doc §8.3); one final row says the limit was hit. */
export const MAX_LOG_ROWS = 1000;

export const systemClock: Clock = {
  now: () => new Date(),
  delay: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason as Error);
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(signal.reason as Error);
        },
        { once: true },
      );
    }),
};

/**
 * Saves `execution:log` events as log rows, then publishes every event on Redis for the
 * API's real-time gateway (Phase 11). Events come after the state they describe is saved (§6).
 */
export class WorkerEventPublisher implements EventPublisher {
  private readonly logCounts = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis,
  ) {}

  async publish(event: EngineEvent): Promise<void> {
    if (event.type === 'execution:log') await this.saveLog(event);
    if (event.type === 'execution:updated' && event.finishedAt)
      this.logCounts.delete(event.executionId);
    await this.redis.publish(EVENTS_CHANNEL, JSON.stringify(event));
  }

  private async saveLog(event: Extract<EngineEvent, { type: 'execution:log' }>): Promise<void> {
    const { executionId } = event;
    let count = this.logCounts.get(executionId);
    count ??= await this.prisma.executionLog.count({ where: { executionId } });
    if (count > MAX_LOG_ROWS) return;
    const limitReached = count === MAX_LOG_ROWS;
    await this.prisma.executionLog.create({
      data: {
        executionId,
        nodeId: limitReached ? null : (event.nodeId ?? null),
        level: limitReached ? 'WARN' : (event.level.toUpperCase() as 'INFO'),
        message: limitReached
          ? `Log limit of ${MAX_LOG_ROWS} rows reached; later messages are not saved.`
          : event.message.slice(0, 2000),
      },
    });
    this.logCounts.set(executionId, count + 1);
  }
}

/** Schedules a delayed job that resumes a waiting execution (§5.7). */
export class QueueResumeScheduler implements ResumeScheduler {
  constructor(private readonly queue: Queue<ExecutionJob>) {}

  async scheduleResume(executionId: string, resumeAt: Date): Promise<void> {
    await this.queue.add(
      'resume',
      { executionId },
      {
        jobId: resumeJobId(executionId, resumeAt),
        delay: Math.max(0, resumeAt.getTime() - Date.now()),
        priority: 1,
      },
    );
  }
}
