import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Prisma, PrismaClient } from '@flowforge/database';
import { scheduleJobScheduler, type TriggerJob } from '@flowforge/server-common';
import type { WorkflowGraph } from '@flowforge/shared-types';
import type { Queue } from 'bullmq';
import { TRIGGERS_QUEUE } from './queue.provider.js';

type Tx = Prisma.TransactionClient;

/**
 * Keeps `scheduled_triggers` in step with the published graph (one row per Schedule Trigger),
 * then mirrors the rows into BullMQ job schedulers (R12). MySQL is the truth: if Redis is
 * unreachable after the commit, the worker's reconciliation registers the schedulers later.
 */
@Injectable()
export class ScheduledTriggersService {
  private readonly logger = new Logger('ScheduledTriggers');

  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(TRIGGERS_QUEUE) private readonly queue: Queue<TriggerJob>,
  ) {}

  /** Inside the publish/activate/deactivate/archive transaction. `graph` null turns all off. */
  async sync(
    tx: Tx,
    workflow: { id: string; workspaceId: string },
    graph: WorkflowGraph | null,
    active: boolean,
  ): Promise<void> {
    if (!graph) {
      await tx.scheduledTrigger.updateMany({
        where: { workflowId: workflow.id },
        data: { isActive: false },
      });
      return;
    }
    const nodes = graph.nodes.filter((node) => node.type === 'scheduleTrigger');
    for (const node of nodes) {
      const settings = {
        cronExpression: String(node.config['cron'] ?? '').trim(),
        timezone: String(node.config['timezone'] ?? 'UTC'),
        isActive: active,
      };
      await tx.scheduledTrigger.upsert({
        where: { workflowId_nodeId: { workflowId: workflow.id, nodeId: node.id } },
        update: settings,
        create: {
          ...settings,
          workflowId: workflow.id,
          workspaceId: workflow.workspaceId,
          nodeId: node.id,
        },
      });
    }
    await tx.scheduledTrigger.updateMany({
      where: { workflowId: workflow.id, nodeId: { notIn: nodes.map((node) => node.id) } },
      data: { isActive: false },
    });
  }

  /** After the commit: registers active schedules and removes inactive ones. */
  async apply(workflowId: string): Promise<void> {
    const triggers = await this.prisma.scheduledTrigger.findMany({ where: { workflowId } });
    try {
      for (const trigger of triggers) {
        if (trigger.isActive) await this.queue.upsertJobScheduler(...scheduleJobScheduler(trigger));
        else await this.queue.removeJobScheduler(trigger.id);
      }
    } catch (error) {
      this.logger.warn(
        { workflowId, error: (error as Error).message },
        'Could not update job schedulers; reconciliation will retry',
      );
    }
  }
}
