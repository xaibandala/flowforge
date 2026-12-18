import type { PrismaClient } from '@flowforge/database';
import { type ExecutionJob, resumeJobId } from '@flowforge/server-common';
import { executionRoom, type ServerToClientEvents, workspaceRoom } from '@flowforge/shared-types';
import type { Emitter } from '@socket.io/redis-emitter';
import { SecretRedactor } from '../credentials/redactor.js';
import type { Clock, EngineEvent, EventPublisher, ResumeScheduler } from '@flowforge/workflow-core';
import type { Queue } from 'bullmq';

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
 * Saves `execution:log` events as log rows, then emits every event to Socket.IO rooms through
 * the Redis emitter, which reaches every API instance (execution-engine.md §6). Events come
 * after the state they describe is saved, so a client that missed some can reload over REST.
 */
export class WorkerEventPublisher implements EventPublisher {
  private readonly logCounts = new Map<string, number>();
  private readonly owners = new Map<string, { workspaceId: string; workflowId: string }>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly emitter: Emitter<ServerToClientEvents>,
    private readonly redactor: SecretRedactor = new SecretRedactor(),
  ) {}

  async publish(unsafe: EngineEvent): Promise<void> {
    const event = this.redactor.redact(unsafe.executionId, unsafe);
    if (event.type === 'execution:log') await this.saveLog(event);
    const room = executionRoom(event.executionId);
    try {
      if (event.type === 'execution:updated') {
        const owner = await this.ownerOf(event.executionId);
        if (event.finishedAt) {
          this.logCounts.delete(event.executionId);
          this.owners.delete(event.executionId);
        }
        // Finished or waiting: the run resolves its credentials again if it resumes.
        if (event.finishedAt || event.status === 'WAITING') this.redactor.clear(event.executionId);
        this.emitter.to([room, workspaceRoom(owner.workspaceId)]).emit('execution:updated', {
          ...owner,
          executionId: event.executionId,
          status: event.status,
          seq: event.seq,
          startedAt: event.startedAt?.toISOString(),
          finishedAt: event.finishedAt?.toISOString(),
        });
      } else if (event.type === 'node:updated') {
        const { type: _type, ...payload } = event;
        this.emitter.to(room).emit('node:updated', payload);
      } else {
        const { type: _type, ...payload } = event;
        this.emitter
          .to(room)
          .emit('execution:log', { ...payload, createdAt: new Date().toISOString() });
      }
    } catch {
      // Live updates are best effort: the saved state is the truth and clients resync over REST.
    }
  }

  private async ownerOf(executionId: string) {
    let owner = this.owners.get(executionId);
    if (!owner) {
      owner = await this.prisma.execution.findUniqueOrThrow({
        where: { id: executionId },
        select: { workspaceId: true, workflowId: true },
      });
      this.owners.set(executionId, owner);
    }
    return owner;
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
