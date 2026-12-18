import { randomUUID } from 'node:crypto';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@flowforge/database';
import { parseEnv } from '@flowforge/server-common';
import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { RedisThrottlerStorage } from '../src/common/throttling/redis-throttler.storage.js';
import { ENV } from '../src/infrastructure/infrastructure.module.js';
import { TRIGGERS_QUEUE } from '../src/modules/schedules/queue.provider.js';
import { MailService } from '../src/modules/mail/mail.service.js';

const enabled = process.env['RUN_INTEGRATION'] === '1';
const runId = randomUUID().slice(0, 8);
const origin = 'http://localhost:5173';
const v1 = '/api/v1';

function graphWith(cron: string, timezone = 'Asia/Manila') {
  return {
    schemaVersion: 1,
    nodes: [
      {
        id: 'tick',
        type: 'scheduleTrigger',
        typeVersion: 1,
        name: 'Schedule',
        position: { x: 0, y: 0 },
        config: { cron, timezone },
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
    edges: [
      { id: 'e1', source: 'tick', target: 'log', sourceHandle: 'main', targetHandle: 'main' },
    ],
  };
}

describe.skipIf(!enabled)('schedule sync with MySQL and Redis', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let queue: Queue;
  const users: string[] = [];
  let ownerToken: string;
  let viewerToken: string;
  let base: string;

  const server = () => app.getHttpServer();
  const authed = (token: string, method: 'get' | 'post' | 'patch', path: string) =>
    request(server())
      [method](base + path)
      .set('Origin', origin)
      .auth(token, { type: 'bearer' });

  async function register(name: string) {
    const response = await request(server())
      .post(v1 + '/auth/register')
      .set('Origin', origin)
      .send({
        email: `${name}-${runId}@example.test`,
        name,
        password: 'a unique test password 986!',
      })
      .expect(201);
    users.push(response.body.data.user.id);
    const me = await request(server())
      .get(v1 + '/auth/me')
      .auth(response.body.data.accessToken, { type: 'bearer' })
      .expect(200);
    return {
      id: response.body.data.user.id as string,
      token: response.body.data.accessToken as string,
      workspaceId: me.body.data.workspaces[0].id as string,
    };
  }

  beforeAll(async () => {
    const env = parseEnv({
      ...process.env,
      APP_URL: origin,
      LOG_LEVEL: 'fatal',
      QUEUE_PREFIX: `fftest:${runId}`,
    });
    if (!new URL(env.DATABASE_URL).pathname.endsWith('_test'))
      throw new Error('Use a dedicated _test database.');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(env)
      .overrideProvider(MailService)
      .useValue({ send: async () => true, appUrl: (path: string) => origin + path })
      .overrideProvider(RedisThrottlerStorage)
      .useFactory({
        inject: [Redis],
        factory: (client: Redis) => new RedisThrottlerStorage(client, `ff:integration:${runId}`),
      })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app, env);
    await app.init();
    db = app.get(PrismaClient);
    queue = app.get(TRIGGERS_QUEUE);
    const owner = await register('sched-owner');
    const viewer = await register('sched-viewer');
    ownerToken = owner.token;
    viewerToken = viewer.token;
    base = `${v1}/workspaces/${owner.workspaceId}`;
    await db.workspaceMember.create({
      data: { workspaceId: owner.workspaceId, userId: viewer.id, role: 'VIEWER' },
    });
  }, 60_000);

  afterAll(async () => {
    if (db) {
      await db.workspace.deleteMany({ where: { createdById: { in: users } } });
      await db.auditLog.deleteMany({ where: { actorUserId: { in: users } } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    }
    await queue?.obliterate({ force: true }).catch(() => undefined);
    await app?.close();
  }, 30_000);

  const schedulers = async () => queue.getJobSchedulers(0, -1);

  it('mirrors publish, activate, republish, deactivate and archive into BullMQ', async () => {
    const created = await authed(ownerToken, 'post', '/workflows')
      .send({ name: `Schedule ${randomUUID()}`, graph: graphWith('0 9 * * *') })
      .expect(201);
    const id = created.body.data.id as string;
    await authed(ownerToken, 'post', `/workflows/${id}/publish`)
      .send({ expectedRevision: created.body.data.draftRevision })
      .expect(201);
    const trigger = await db.scheduledTrigger.findFirstOrThrow({ where: { workflowId: id } });
    expect(trigger).toMatchObject({ nodeId: 'tick', cronExpression: '0 9 * * *', isActive: false });
    expect((await schedulers()).find((s) => s.key === trigger.id)).toBeUndefined();

    await authed(viewerToken, 'post', `/workflows/${id}/activate`).expect(403);
    await authed(ownerToken, 'post', `/workflows/${id}/activate`).expect(200);
    expect((await schedulers()).find((s) => s.key === trigger.id)).toMatchObject({
      pattern: '0 9 * * *',
      tz: 'Asia/Manila',
    });

    // Republishing with a new cron updates the same scheduler.
    const draft = await authed(ownerToken, 'get', `/workflows/${id}`).expect(200);
    const updated = await authed(ownerToken, 'patch', `/workflows/${id}`)
      .send({
        expectedRevision: draft.body.data.draftRevision,
        graph: graphWith('*/15 * * * *', 'UTC'),
      })
      .expect(200);
    await authed(ownerToken, 'post', `/workflows/${id}/publish`)
      .send({ expectedRevision: updated.body.data.draftRevision })
      .expect(201);
    const mine = (await schedulers()).filter((s) => s.key === trigger.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ pattern: '*/15 * * * *', tz: 'UTC' });

    await authed(ownerToken, 'post', `/workflows/${id}/deactivate`).expect(200);
    expect((await schedulers()).find((s) => s.key === trigger.id)).toBeUndefined();
    expect(
      (await db.scheduledTrigger.findUniqueOrThrow({ where: { id: trigger.id } })).isActive,
    ).toBe(false);

    await authed(ownerToken, 'post', `/workflows/${id}/activate`).expect(200);
    expect((await schedulers()).find((s) => s.key === trigger.id)).toBeDefined();
    await authed(ownerToken, 'post', `/workflows/${id}/archive`).expect(200);
    expect((await schedulers()).find((s) => s.key === trigger.id)).toBeUndefined();
  });

  it('refuses to publish an invalid schedule', async () => {
    for (const [cron, timezone] of [
      ['* * * * * *', 'UTC'],
      ['0 9 * * *', 'Mars/Olympus'],
    ]) {
      const created = await authed(ownerToken, 'post', '/workflows')
        .send({ name: `Bad ${randomUUID()}`, graph: graphWith(cron!, timezone) })
        .expect(201);
      await authed(ownerToken, 'post', `/workflows/${created.body.data.id}/publish`)
        .send({ expectedRevision: created.body.data.draftRevision })
        .expect(422);
    }
  });
});
