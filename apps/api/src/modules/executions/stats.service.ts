import { Inject, Injectable } from '@nestjs/common';
import { PrismaClient } from '@flowforge/database';
import type { ExecutionJob } from '@flowforge/server-common';
import type { StatsQuery, WorkspaceStats } from '@flowforge/shared-types';
import type { Queue } from 'bullmq';
import { EXECUTIONS_QUEUE } from './queue.provider.js';

const RANGE_MS = { '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 } as const;
const DAY_MS = 86_400_000;

/** S1: dashboard numbers for one workspace, from the indexed `executions` table. */
@Injectable()
export class StatsService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(EXECUTIONS_QUEUE) private readonly queue: Queue<ExecutionJob>,
  ) {}

  async get(workspaceId: string, query: StatsQuery, now = new Date()): Promise<WorkspaceStats> {
    const since = new Date(now.getTime() - RANGE_MS[query.range]);
    const where = { workspaceId, createdAt: { gte: since } };
    const [byStatus, duration, activeWorkflows, failing, days, counts] = await Promise.all([
      this.prisma.execution.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.execution.aggregate({
        where: { ...where, durationMs: { not: null } },
        _avg: { durationMs: true },
      }),
      this.prisma.workflow.count({ where: { workspaceId, status: 'ACTIVE' } }),
      this.prisma.execution.groupBy({
        by: ['workflowId'],
        where: { ...where, status: 'FAILED' },
        _count: { _all: true },
        orderBy: { _count: { workflowId: 'desc' } },
        take: 5,
      }),
      this.prisma.$queryRaw<
        { day: Date | string; success: bigint | number; failed: bigint | number }[]
      >`
        SELECT DATE(created_at) AS day,
               SUM(status = 'SUCCESS') AS success,
               SUM(status = 'FAILED') AS failed
        FROM executions
        WHERE workspace_id = ${workspaceId} AND created_at >= ${since}
        GROUP BY DATE(created_at)`,
      this.queueCounts(),
    ]);

    const count = (status: string) =>
      byStatus.find((row) => row.status === status)?._count._all ?? 0;
    const success = count('SUCCESS');
    const failed = count('FAILED');
    const cancelled = count('CANCELLED');
    const finished = success + failed + cancelled;

    const names = new Map(
      (
        await this.prisma.workflow.findMany({
          where: { id: { in: failing.map((row) => row.workflowId) } },
          select: { id: true, name: true },
        })
      ).map((workflow) => [workflow.id, workflow.name]),
    );

    return {
      range: query.range,
      totals: {
        executions: byStatus.reduce((sum, row) => sum + row._count._all, 0),
        success,
        failed,
        cancelled,
        successRate: finished ? Math.round((success / finished) * 10_000) / 10_000 : null,
      },
      byDay: fillDays(since, now, days),
      avgDurationMs:
        duration._avg.durationMs === null ? null : Math.round(duration._avg.durationMs),
      activeWorkflows,
      topFailingWorkflows: failing.map((row) => ({
        workflowId: row.workflowId,
        name: names.get(row.workflowId) ?? 'Deleted workflow',
        failures: row._count._all,
      })),
      queue: counts,
    };
  }

  private async queueCounts(): Promise<WorkspaceStats['queue']> {
    try {
      const counts = await this.queue.getJobCounts('waiting', 'prioritized', 'active', 'delayed');
      return {
        waiting: (counts['waiting'] ?? 0) + (counts['prioritized'] ?? 0),
        active: counts['active'] ?? 0,
        delayed: counts['delayed'] ?? 0,
      };
    } catch {
      return { waiting: 0, active: 0, delayed: 0 };
    }
  }
}

/** UTC days from `since` to `now`, with zeros for days that had no runs. */
export function fillDays(
  since: Date,
  now: Date,
  rows: { day: Date | string; success: bigint | number; failed: bigint | number }[],
): WorkspaceStats['byDay'] {
  const key = (day: Date | string) =>
    typeof day === 'string' ? day.slice(0, 10) : day.toISOString().slice(0, 10);
  const found = new Map(rows.map((row) => [key(row.day), row]));
  const days: WorkspaceStats['byDay'] = [];
  const start = Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate());
  for (let time = start; time <= now.getTime(); time += DAY_MS) {
    const date = new Date(time).toISOString().slice(0, 10);
    const row = found.get(date);
    days.push({ date, success: Number(row?.success ?? 0), failed: Number(row?.failed ?? 0) });
  }
  return days;
}
