import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@flowforge/database';
import { parseEnv, realtimeKey } from '@flowforge/server-common';
import {
  type ClientToServerEvents,
  executionRoom,
  type ExecutionUpdatedEvent,
  type JoinAck,
  type ServerToClientEvents,
  workspaceRoom,
} from '@flowforge/shared-types';
import { Emitter } from '@socket.io/redis-emitter';
import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { RedisThrottlerStorage } from '../src/common/throttling/redis-throttler.storage.js';
import { ENV } from '../src/infrastructure/infrastructure.module.js';
import { EXECUTIONS_QUEUE } from '../src/modules/executions/queue.provider.js';
import { MailService } from '../src/modules/mail/mail.service.js';

const enabled = process.env['RUN_INTEGRATION'] === '1';
const runId = randomUUID().slice(0, 8);
const origin = 'http://localhost:5173';
const v1 = '/api/v1';
const graph = { schemaVersion: 1, nodes: [], edges: [] };

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

describe.skipIf(!enabled)('real-time gateway and stats with MySQL and Redis', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let emitter: Emitter<ServerToClientEvents>;
  let url: string;
  const users: string[] = [];
  const sockets: Client[] = [];

  async function register(name: string) {
    const response = await request(app.getHttpServer())
      .post(v1 + '/auth/register')
      .set('Origin', origin)
      .send({
        email: `${name}-${runId}@example.test`,
        name,
        password: 'a unique test password 986!',
      })
      .expect(201);
    users.push(response.body.data.user.id);
    const me = await request(app.getHttpServer())
      .get(v1 + '/auth/me')
      .auth(response.body.data.accessToken, { type: 'bearer' })
      .expect(200);
    return {
      id: response.body.data.user.id as string,
      token: response.body.data.accessToken as string,
      workspaceId: me.body.data.workspaces[0].id as string,
    };
  }

  /** Connects, or rejects with the connect_error message. */
  function connect(token?: string): Promise<Client> {
    const socket: Client = io(url, {
      path: '/socket.io',
      auth: token ? { token } : {},
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    return new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', (error) => reject(error));
    });
  }

  const join = (socket: Client, workspaceId: string, executionId?: string) =>
    new Promise<JoinAck>((resolve) =>
      executionId
        ? socket.emit('execution:join', { workspaceId, executionId }, resolve)
        : socket.emit('workspace:join', { workspaceId }, resolve),
    );

  /** Events of one type received in `ms`. */
  function collect<E extends keyof ServerToClientEvents>(socket: Client, event: E, ms = 400) {
    const received: Parameters<ServerToClientEvents[E]>[0][] = [];
    const listener = ((payload: Parameters<ServerToClientEvents[E]>[0]) =>
      received.push(payload)) as never;
    socket.on(event, listener);
    return new Promise<typeof received>((resolve) =>
      setTimeout(() => {
        socket.off(event, listener);
        resolve(received);
      }, ms),
    );
  }

  async function execution(workspaceId: string, status = 'RUNNING', durationMs?: number) {
    const workflow = await db.workflow.create({
      data: { workspaceId, name: `Live ${randomUUID()}`, draftGraph: graph, status: 'ACTIVE' },
    });
    return db.execution.create({
      data: {
        workspaceId,
        workflowId: workflow.id,
        mode: 'MANUAL',
        status: status as 'RUNNING',
        triggerNodeId: 'start',
        draftGraphSnapshot: graph,
        priority: 1,
        eventSeq: 4,
        durationMs: durationMs ?? null,
      },
    });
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
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    db = app.get(PrismaClient);
    // The worker's side: the same emitter and key it uses (execution-engine.md §6).
    emitter = new Emitter(app.get(Redis), { key: realtimeKey(env.QUEUE_PREFIX) });
  }, 60_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    if (db) {
      await db.workspace.deleteMany({ where: { createdById: { in: users } } });
      await db.auditLog.deleteMany({ where: { actorUserId: { in: users } } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    }
    await app
      .get<Queue>(EXECUTIONS_QUEUE)
      ?.obliterate({ force: true })
      .catch(() => undefined);
    await app?.close();
  }, 30_000);

  it('rejects connections without a valid access token', async () => {
    await expect(connect()).rejects.toThrow('UNAUTHENTICATED');
    await expect(connect('not-a-token')).rejects.toThrow('UNAUTHENTICATED');
  });

  it('joins rooms only with access, and stops a removed member at once', async () => {
    const owner = await register('live-owner');
    const outsider = await register('live-outsider');
    const viewer = await register('live-viewer');
    const member = await db.workspaceMember.create({
      data: { workspaceId: owner.workspaceId, userId: viewer.id, role: 'VIEWER' },
    });
    const run = await execution(owner.workspaceId);
    const foreign = await execution(outsider.workspaceId);

    const ownerSocket = await connect(owner.token);
    const outsiderSocket = await connect(outsider.token);
    const viewerSocket = await connect(viewer.token);
    expect(await join(ownerSocket, owner.workspaceId)).toEqual({ ok: true });
    expect(await join(ownerSocket, owner.workspaceId, run.id)).toEqual({ ok: true, eventSeq: 4 });
    expect(await join(outsiderSocket, owner.workspaceId)).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await join(outsiderSocket, owner.workspaceId, run.id)).toMatchObject({ ok: false });
    // An execution of another workspace cannot be joined through one's own workspace.
    expect(await join(ownerSocket, owner.workspaceId, foreign.id)).toMatchObject({ ok: false });
    expect(await join(viewerSocket, owner.workspaceId)).toEqual({ ok: true });
    expect(await join(viewerSocket, owner.workspaceId, run.id)).toMatchObject({ ok: true });

    const event: ExecutionUpdatedEvent = {
      workspaceId: owner.workspaceId,
      workflowId: run.workflowId,
      executionId: run.id,
      status: 'SUCCESS',
      seq: 5,
    };
    const ownerSees = collect(ownerSocket, 'execution:updated');
    const viewerSees = collect(viewerSocket, 'execution:updated');
    const outsiderSees = collect(outsiderSocket, 'execution:updated');
    emitter
      .to([executionRoom(run.id), workspaceRoom(owner.workspaceId)])
      .emit('execution:updated', event);
    expect(await ownerSees).toEqual([event]); // once, though the socket is in both rooms
    expect(await viewerSees).toEqual([event]);
    expect(await outsiderSees).toEqual([]);

    await request(app.getHttpServer())
      .delete(`${v1}/workspaces/${owner.workspaceId}/members/${member.id}`)
      .set('Origin', origin)
      .auth(owner.token, { type: 'bearer' })
      .expect(204);
    const afterOwner = collect(ownerSocket, 'node:updated');
    const afterViewer = collect(viewerSocket, 'node:updated');
    const afterViewerWs = collect(viewerSocket, 'execution:updated');
    emitter.to(executionRoom(run.id)).emit('node:updated', {
      executionId: run.id,
      nodeId: 'a',
      status: 'SUCCESS',
      attempt: 1,
      seq: 6,
    });
    emitter.to(workspaceRoom(owner.workspaceId)).emit('execution:updated', { ...event, seq: 7 });
    expect(await afterOwner).toHaveLength(1);
    expect(await afterViewer).toEqual([]);
    expect(await afterViewerWs).toEqual([]);
    // And cannot join again.
    expect(await join(viewerSocket, owner.workspaceId, run.id)).toMatchObject({ ok: false });
  });

  it('returns workspace stats (S1)', async () => {
    const owner = await register('stats-owner');
    for (const [status, duration] of [
      ['SUCCESS', 100],
      ['SUCCESS', 300],
      ['FAILED', 200],
      ['CANCELLED', undefined],
      ['RUNNING', undefined],
    ] as const)
      await execution(owner.workspaceId, status, duration);
    const response = await request(app.getHttpServer())
      .get(`${v1}/workspaces/${owner.workspaceId}/stats?range=7d`)
      .set('Origin', origin)
      .auth(owner.token, { type: 'bearer' })
      .expect(200);
    const stats = response.body.data;
    expect(stats.totals).toEqual({
      executions: 5,
      success: 2,
      failed: 1,
      cancelled: 1,
      successRate: 0.5,
    });
    expect(stats.avgDurationMs).toBe(200);
    expect(stats.activeWorkflows).toBe(5);
    expect(stats.topFailingWorkflows).toHaveLength(1);
    expect(stats.topFailingWorkflows[0].failures).toBe(1);
    expect(stats.byDay.length).toBeGreaterThanOrEqual(7);
    const today = new Date().toISOString().slice(0, 10);
    expect(stats.byDay.at(-1)).toEqual({ date: today, success: 2, failed: 1 });
    expect(stats.queue).toEqual({
      waiting: expect.any(Number),
      active: expect.any(Number),
      delayed: expect.any(Number),
    });
    await request(app.getHttpServer())
      .get(`${v1}/workspaces/${owner.workspaceId}/stats?range=1y`)
      .set('Origin', origin)
      .auth(owner.token, { type: 'bearer' })
      .expect(400);
  });
});
