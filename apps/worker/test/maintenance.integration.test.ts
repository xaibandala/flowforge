import { randomUUID } from 'node:crypto';
import { createPrismaClient, executionQuotaReached, type PrismaClient } from '@flowforge/database';
import { parseEnv } from '@flowforge/server-common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RetentionService } from '../src/maintenance/retention.service.js';

const enabled = process.env['RUN_INTEGRATION'] === '1';
const DAY = 24 * 60 * 60 * 1000;

describe.skipIf(!enabled)('retention and quotas, with MySQL', () => {
  let db: PrismaClient;
  let userId: string;
  let workspaceId: string;
  let workflowId: string;
  let versionId: string;

  beforeAll(async () => {
    const env = parseEnv({ ...process.env, LOG_LEVEL: 'fatal' });
    if (!new URL(env.DATABASE_URL).pathname.endsWith('_test'))
      throw new Error('Use a dedicated _test database.');
    db = createPrismaClient(env.DATABASE_URL);
    const runId = randomUUID().slice(0, 8);
    userId = (
      await db.user.create({
        data: { email: `retention-${runId}@example.test`, name: 'Retention', passwordHash: 'x' },
      })
    ).id;
    workspaceId = (
      await db.workspace.create({
        data: { name: `Retention ${runId}`, slug: `retention-${runId}`, createdById: userId },
      })
    ).id;
    workflowId = (
      await db.workflow.create({ data: { workspaceId, name: 'Old runs', draftGraph: {} } })
    ).id;
    versionId = (
      await db.workflowVersion.create({
        data: { workflowId, versionNumber: 1, graph: {}, graphSchemaVersion: 1 },
      })
    ).id;
  });

  afterAll(async () => {
    if (db && workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    if (db && userId) {
      await db.refreshToken.deleteMany({ where: { userId } });
      await db.user.deleteMany({ where: { id: userId } });
    }
    await db?.$disconnect();
  });

  const execution = (status: 'SUCCESS' | 'FAILED' | 'RUNNING' | 'WAITING', ageDays: number) =>
    db.execution.create({
      data: {
        workspaceId,
        workflowId,
        workflowVersionId: versionId,
        mode: 'MANUAL',
        status,
        triggerNodeId: 'start',
        createdAt: new Date(Date.now() - ageDays * DAY),
        nodes: { create: { nodeId: 'start', nodeType: 'manualTrigger', status: 'SUCCESS' } },
        logs: { create: { level: 'INFO', message: 'hello' } },
      },
    });

  it('deletes finished executions past retention with their nodes and logs, nothing else', async () => {
    const old = await execution('SUCCESS', 40);
    const oldFailed = await execution('FAILED', 31);
    const recent = await execution('SUCCESS', 5);
    const stillRunning = await execution('RUNNING', 40);
    const waiting = await execution('WAITING', 40);
    const family = randomUUID();
    await db.refreshToken.create({
      data: {
        userId,
        familyId: family,
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() - 2 * DAY),
      },
    });

    const result = await new RetentionService(db, { EXECUTION_RETENTION_DAYS: 30 }).cleanup();
    expect(result.executions).toBeGreaterThanOrEqual(2);
    expect(result.refreshTokens).toBeGreaterThanOrEqual(1);
    const left = await db.execution.findMany({ where: { workflowId }, select: { id: true } });
    expect(left.map((row) => row.id).sort()).toEqual(
      [recent.id, stillRunning.id, waiting.id].sort(),
    );
    expect(
      await db.nodeExecution.count({ where: { executionId: { in: [old.id, oldFailed.id] } } }),
    ).toBe(0);
    expect(
      await db.executionLog.count({ where: { executionId: { in: [old.id, oldFailed.id] } } }),
    ).toBe(0);

    // 0 keeps executions forever.
    await execution('SUCCESS', 400);
    expect(
      (await new RetentionService(db, { EXECUTION_RETENTION_DAYS: 0 }).cleanup()).executions,
    ).toBe(0);
  });

  it('counts executions of the last 24 hours for the demo quota', async () => {
    const before = await db.execution.count({
      where: { workspaceId, createdAt: { gte: new Date(Date.now() - DAY) } },
    });
    expect(await executionQuotaReached(db, workspaceId, before + 1)).toBe(false);
    await execution('SUCCESS', 0);
    expect(await executionQuotaReached(db, workspaceId, before + 1)).toBe(true);
  });
});
