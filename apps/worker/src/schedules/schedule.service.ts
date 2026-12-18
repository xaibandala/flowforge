import { Inject, Injectable, Logger } from '@nestjs/common';
import { executionQuotaReached, PrismaClient } from '@flowforge/database';
import {
  type Env,
  EXECUTION_PRIORITY,
  type ExecutionJob,
  executionJobId,
  scheduleDedupeKey,
  scheduleJobScheduler,
  type TriggerJob,
} from '@flowforge/server-common';
import type { Queue } from 'bullmq';
import { EXECUTIONS_QUEUE } from '../executions/queue.provider.js';
import { ENV } from '../infrastructure.module.js';
import { TRIGGERS_QUEUE } from './queue.provider.js';

/** Scheduler on the triggers queue that runs schedule reconciliation itself. */
export const RECONCILE_SCHEDULER_ID = 'reconcile-schedules';

export type FireResult = 'queued' | 'duplicate' | 'inactive' | 'quota';

export interface ScheduleReconcileResult {
  registered: string[];
  removed: string[];
}

/** Turns schedule occurrences into executions, and keeps BullMQ schedulers matching MySQL. */
@Injectable()
export class ScheduleService {
  private readonly logger = new Logger('Schedules');

  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(TRIGGERS_QUEUE) private readonly triggers: Queue<TriggerJob>,
    @Inject(EXECUTIONS_QUEUE) private readonly executions: Queue<ExecutionJob>,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * One occurrence of a schedule. The dedupe key makes a second delivery of the same occurrence
   * (another worker, a retry, a re-created scheduler) a no-op instead of a second run.
   */
  async fire(scheduledTriggerId: string, scheduledAt: Date): Promise<FireResult> {
    const trigger = await this.prisma.scheduledTrigger.findUnique({
      where: { id: scheduledTriggerId },
      include: { workflow: { select: { status: true, publishedVersionId: true } } },
    });
    const versionId = trigger?.workflow.publishedVersionId;
    if (!trigger?.isActive || trigger.workflow.status !== 'ACTIVE' || !versionId) {
      // Deactivated between the scheduler's tick and now, or the row is gone.
      await this.triggers.removeJobScheduler(scheduledTriggerId);
      return 'inactive';
    }
    // DEMO_MODE (R19): an occurrence over the quota is skipped, not queued for later.
    if (
      this.env.DEMO_MODE &&
      (await executionQuotaReached(
        this.prisma,
        trigger.workspaceId,
        this.env.DEMO_EXECUTIONS_PER_DAY,
      ))
    )
      return 'quota';
    let executionId: string;
    try {
      const execution = await this.prisma.execution.create({
        data: {
          workspaceId: trigger.workspaceId,
          workflowId: trigger.workflowId,
          workflowVersionId: versionId,
          mode: 'SCHEDULE',
          status: 'QUEUED',
          triggerNodeId: trigger.nodeId,
          triggerData: {
            scheduledFor: scheduledAt.toISOString(),
            firedAt: new Date().toISOString(),
            cron: trigger.cronExpression,
            timezone: trigger.timezone,
          },
          dedupeKey: scheduleDedupeKey(trigger.id, scheduledAt),
          priority: EXECUTION_PRIORITY.SCHEDULE,
          queuedAt: new Date(),
        },
      });
      executionId = execution.id;
    } catch (error) {
      if ((error as { code?: unknown }).code === 'P2002') return 'duplicate';
      throw error;
    }
    await this.prisma.scheduledTrigger.update({
      where: { id: trigger.id },
      data: { lastFiredAt: scheduledAt },
    });
    // If this add fails, execution reconciliation queues the QUEUED row later.
    await this.executions.add(
      'run',
      { executionId },
      { jobId: executionJobId(executionId), priority: EXECUTION_PRIORITY.SCHEDULE },
    );
    return 'queued';
  }

  /**
   * MySQL is the truth (R12): registers active schedules whose scheduler is missing or out of
   * date, and removes schedulers with no active schedule behind them.
   */
  async reconcile(): Promise<ScheduleReconcileResult> {
    const result: ScheduleReconcileResult = { registered: [], removed: [] };
    const active = await this.prisma.scheduledTrigger.findMany({
      where: { isActive: true, workflow: { status: 'ACTIVE', publishedVersionId: { not: null } } },
      select: { id: true, cronExpression: true, timezone: true },
    });
    const existing = new Map(
      (await this.triggers.getJobSchedulers(0, -1)).map((scheduler) => [scheduler.key, scheduler]),
    );
    for (const trigger of active) {
      const current = existing.get(trigger.id);
      if (current?.pattern === trigger.cronExpression && current.tz === trigger.timezone) continue;
      await this.triggers.upsertJobScheduler(...scheduleJobScheduler(trigger));
      result.registered.push(trigger.id);
    }
    const wanted = new Set(active.map((trigger) => trigger.id));
    for (const key of existing.keys()) {
      if (key === RECONCILE_SCHEDULER_ID || wanted.has(key)) continue;
      await this.triggers.removeJobScheduler(key);
      result.removed.push(key);
    }
    if (result.registered.length || result.removed.length)
      this.logger.warn(result, 'Repaired job schedulers');
    return result;
  }
}
