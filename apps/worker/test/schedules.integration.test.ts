import { randomUUID } from 'node:crypto';
import { type INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type Prisma, PrismaClient } from '@flowforge/database';
import { parseEnv, scheduleDedupeKey, type TriggerJob } from '@flowforge/server-common';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WORKER_TIMINGS, type WorkerTimings } from '../src/executions/execution.processor.js';
import { ENV } from '../src/infrastructure.module.js';
import { TRIGGERS_QUEUE } from '../src/schedules/queue.provider.js';
import { RECONCILE_SCHEDULER_ID, ScheduleService } from '../src/schedules/schedule.service.js';
import { WorkerModule } from '../src/worker.module.js';

const enabled = process.env['RUN_INTEGRATION'] === '1';
const runId = randomUUID().slice(0, 8);

const timings: WorkerTimings = {
  lockDurationMs: 10_000,
  stalledIntervalMs: 5_000,
  reconcileEveryMs: 3_600_000,
  queuedGraceMs: 3_600_000,
};

const graph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'tick',
      type: 'scheduleTrigger',
      typeVersion: 1,
      name: 'Every minute',
      position: { x: 0, y: 0 },
      config: { cron: '* * * * *', timezone: 'Asia/Manila' },
      credentials: {},
      settings: {},
    },
    {
      id: 'log',
      type: 'logMessage',
      typeVersion: 1,
      name: 'Log',
      position: { x: 0, y: 100 },
      config: { level: 'info', message: 'tick' },
      credentials: {},
      settings: {},
    },
  ],
  edges: [{ id: 'e1', source: 'tick', target: 'log', sourceHandle: 'main', targetHandle: 'main' }],
} as unknown as Prisma.InputJsonValue;

async function until<T>(check: () => Promise<T | undefined>, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error('Timed out');
    await new Promise((done) => setTimeout(done, 100));
  }
}

describe.skipIf(!enabled)('schedules through BullMQ with MySQL and Redis', () => {
  // Two worker instances sharing one database and one Redis, as in production.
  const apps: INestApplicationContext[] = [];
  let db: PrismaClient;
  let queue: Queue<TriggerJob>;
  let userId: string;
  let workspaceId: string;

  async function boot() {
    const env = parseEnv({ ...process.env, LOG_LEVEL: 'fatal', QUEUE_PREFIX: `fftest:${runId}` });
    if (!new URL(env.DATABASE_URL).pathname.endsWith('_test'))
      throw new Error('Use a dedicated _test database.');
    const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(ENV)
      .useValue(env)
      .overrideProvider(WORKER_TIMINGS)
      .useValue(timings)
      .compile();
    const app = await moduleRef.init();
    apps.push(app);
    return app;
  }

  beforeAll(async () => {
    const first = await boot();
    await boot();
    db = first.get(PrismaClient);
    queue = first.get(TRIGGERS_QUEUE);
    userId = (
      await db.user.create({
        data: { email: `sched-${runId}@example.test`, name: 'Schedule test', passwordHash: 'x' },
      })
    ).id;
    workspaceId = (
      await db.workspace.create({
        data: { name: `Schedules ${runId}`, slug: `sched-${runId}`, createdById: userId },
      })
    ).id;
  }, 60_000);

  afterAll(async () => {
    if (db && workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    if (db && userId) await db.user.deleteMany({ where: { id: userId } });
    await queue?.obliterate({ force: true }).catch(() => undefined);
    for (const app of apps) await app.close();
  }, 30_000);

  /** An ACTIVE workflow with a published version and an active scheduled trigger. */
  async function activeSchedule(cronExpression = '* * * * *') {
    const workflow = await db.workflow.create({
      data: {
        workspaceId,
        name: `Scheduled ${randomUUID()}`,
        draftGraph: graph,
        status: 'ACTIVE',
      },
    });
    const version = await db.workflowVersion.create({
      data: { workflowId: workflow.id, versionNumber: 1, graph, graphSchemaVersion: 1 },
    });
    await db.workflow.update({
      where: { id: workflow.id },
      data: { publishedVersionId: version.id },
    });
    return db.scheduledTrigger.create({
      data: {
        workspaceId,
        workflowId: workflow.id,
        nodeId: 'tick',
        cronExpression,
        timezone: 'Asia/Manila',
        isActive: true,
      },
    });
  }

  const schedulerOf = async (id: string) =>
    (await queue.getJobSchedulers(0, -1)).find((scheduler) => scheduler.key === id);
  const occurrencesOf = async (id: string) =>
    (await queue.getDelayed()).filter((job) => job.id?.startsWith(`repeat:${id}:`));

  it('registers one scheduler and runs each occurrence once with two workers', async () => {
    const trigger = await activeSchedule();
    // Both instances reconcile (as at startup): one scheduler, one pending occurrence.
    for (const app of apps) await app.get(ScheduleService).reconcile();
    expect(await schedulerOf(trigger.id)).toMatchObject({
      pattern: '* * * * *',
      tz: 'Asia/Manila',
    });
    const [occurrence, ...others] = await occurrencesOf(trigger.id);
    expect(others).toHaveLength(0);
    const scheduledFor = new Date(Number(occurrence!.id!.split(':').at(-1)));
    expect(scheduledFor.getUTCSeconds()).toBe(0);

    // Fire it now instead of waiting for the minute.
    await occurrence!.promote();
    const execution = await until(
      async () =>
        (await db.execution.findFirst({ where: { workflowId: trigger.workflowId } })) ?? undefined,
    );
    expect(execution).toMatchObject({
      mode: 'SCHEDULE',
      triggerNodeId: 'tick',
      priority: 3,
      dedupeKey: scheduleDedupeKey(trigger.id, scheduledFor),
    });
    expect(execution.triggerData).toMatchObject({
      scheduledFor: scheduledFor.toISOString(),
      cron: '* * * * *',
      timezone: 'Asia/Manila',
    });
    // The run itself completes through the executions queue.
    await until(async () => {
      const row = await db.execution.findUnique({ where: { id: execution.id } });
      return row?.status === 'SUCCESS' ? row : undefined;
    });

    // The same occurrence delivered again (on either worker) starts nothing.
    for (const app of apps)
      expect(await app.get(ScheduleService).fire(trigger.id, scheduledFor)).toBe('duplicate');
    expect(await db.execution.count({ where: { workflowId: trigger.workflowId } })).toBe(1);
    expect(
      (await db.scheduledTrigger.findUnique({ where: { id: trigger.id } }))?.lastFiredAt,
    ).toEqual(scheduledFor);
    // BullMQ queued the next minute's occurrence.
    expect((await occurrencesOf(trigger.id)).length).toBe(1);
  }, 30_000);

  it('restores a scheduler deleted by hand and follows cron changes', async () => {
    const trigger = await activeSchedule('0 9 * * *');
    const schedules = apps[0]!.get(ScheduleService);
    await schedules.reconcile();
    await queue.removeJobScheduler(trigger.id);
    expect(await schedulerOf(trigger.id)).toBeUndefined();

    const repaired = await schedules.reconcile();
    expect(repaired.registered).toContain(trigger.id);
    expect(await schedulerOf(trigger.id)).toMatchObject({ pattern: '0 9 * * *' });

    await db.scheduledTrigger.update({
      where: { id: trigger.id },
      data: { cronExpression: '30 8 * * 1-5' },
    });
    expect((await schedules.reconcile()).registered).toContain(trigger.id);
    expect(await schedulerOf(trigger.id)).toMatchObject({ pattern: '30 8 * * 1-5' });
    expect((await schedules.reconcile()).registered).not.toContain(trigger.id);
  });

  it('removes schedulers of deactivated schedules and never fires them', async () => {
    const trigger = await activeSchedule('*/5 * * * *');
    const schedules = apps[1]!.get(ScheduleService);
    await schedules.reconcile();
    expect(await schedulerOf(trigger.id)).toBeDefined();

    await db.workflow.update({ where: { id: trigger.workflowId }, data: { status: 'INACTIVE' } });
    // An occurrence already due when the workflow was deactivated is dropped.
    expect(await schedules.fire(trigger.id, new Date())).toBe('inactive');
    expect(await schedulerOf(trigger.id)).toBeUndefined();

    await schedules.reconcile();
    expect(await schedulerOf(trigger.id)).toBeUndefined();
    // An orphan scheduler (its row deleted) is removed too; reconciliation's own is kept.
    await queue.upsertJobScheduler(
      'orphan-' + runId,
      { pattern: '0 0 * * *' },
      { name: 'schedule' },
    );
    expect((await schedules.reconcile()).removed).toContain('orphan-' + runId);
    expect(await schedulerOf(RECONCILE_SCHEDULER_ID)).toBeDefined();
    expect(await db.execution.count({ where: { workflowId: trigger.workflowId } })).toBe(0);
  });
});
