import { randomUUID } from 'node:crypto';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@flowforge/database';
import { executionJobId, parseEnv } from '@flowforge/server-common';
import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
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
const password = 'a unique test password 986!';

const graph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'start',
      type: 'manualTrigger',
      typeVersion: 1,
      name: 'Start',
      position: { x: 0, y: 0 },
      config: {},
      credentials: {},
      settings: {},
    },
    {
      id: 'log',
      type: 'logMessage',
      typeVersion: 1,
      name: 'Log',
      position: { x: 0, y: 100 },
      config: { level: 'info', message: 'hello' },
      credentials: {},
      settings: {},
    },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'log', sourceHandle: 'main', targetHandle: 'main' }],
};

describe.skipIf(!enabled)('execution endpoints with MySQL and Redis', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let queue: Queue;
  const users: string[] = [];
  let ownerToken: string;
  let viewerToken: string;
  let outsiderToken: string;
  let workspaceId: string;
  let base: string;

  const as = (token: string) => ({
    get: (path: string) =>
      request(app.getHttpServer())
        .get(base + path)
        .auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(base + path)
        .set('Origin', origin)
        .auth(token, { type: 'bearer' })
        .send(body),
  });

  async function register(name: string) {
    const response = await request(app.getHttpServer())
      .post(v1 + '/auth/register')
      .set('Origin', origin)
      .send({ email: `${name}-${runId}@example.test`, name, password })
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
    queue = app.get(EXECUTIONS_QUEUE);

    const owner = await register('exec-owner');
    const viewer = await register('exec-viewer');
    const outsider = await register('exec-outsider');
    ownerToken = owner.token;
    viewerToken = viewer.token;
    outsiderToken = outsider.token;
    workspaceId = owner.workspaceId;
    base = `${v1}/workspaces/${workspaceId}`;
    await db.workspaceMember.create({ data: { workspaceId, userId: viewer.id, role: 'VIEWER' } });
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

  async function createWorkflow(publish: boolean) {
    const created = await as(ownerToken)
      .post('/workflows', { name: `Run ${randomUUID()}`, graph })
      .expect(201);
    const id = created.body.data.id as string;
    if (publish)
      await as(ownerToken)
        .post(`/workflows/${id}/publish`, { expectedRevision: created.body.data.draftRevision })
        .expect(201);
    return { id, revision: created.body.data.draftRevision as number };
  }

  it('starts manual and test runs, and queues a job for each', async () => {
    const draft = await createWorkflow(false);
    const notPublished = await as(ownerToken)
      .post(`/workflows/${draft.id}/execute`, { mode: 'MANUAL' })
      .expect(409);
    expect(notPublished.body.error.code).toBe('NOT_PUBLISHED');
    await as(ownerToken).post(`/workflows/${draft.id}/execute`, { mode: 'TEST' }).expect(400);
    const stale = await as(ownerToken)
      .post(`/workflows/${draft.id}/execute`, {
        mode: 'TEST',
        expectedRevision: draft.revision + 1,
      })
      .expect(409);
    expect(stale.body.error.code).toBe('WORKFLOW_REVISION_CONFLICT');

    const test = await as(ownerToken)
      .post(`/workflows/${draft.id}/execute`, {
        mode: 'TEST',
        expectedRevision: draft.revision,
        input: { hello: 'world' },
      })
      .expect(202);
    expect(test.body.data.status).toBe('QUEUED');
    const testRow = await db.execution.findUniqueOrThrow({
      where: { id: test.body.data.executionId },
    });
    expect(testRow).toMatchObject({
      mode: 'TEST',
      status: 'QUEUED',
      workflowVersionId: null,
      triggerNodeId: 'start',
      triggerData: { hello: 'world' },
      priority: 1,
    });
    expect(testRow.draftGraphSnapshot).toMatchObject({ nodes: [{ id: 'start' }, { id: 'log' }] });
    expect(await queue.getJob(executionJobId(testRow.id))).toBeDefined();

    const published = await createWorkflow(true);
    const manual = await as(ownerToken)
      .post(`/workflows/${published.id}/execute`, { mode: 'MANUAL' })
      .expect(202);
    const manualRow = await db.execution.findUniqueOrThrow({
      where: { id: manual.body.data.executionId },
    });
    expect(manualRow.workflowVersionId).not.toBeNull();

    const badTrigger = await as(ownerToken)
      .post(`/workflows/${published.id}/execute`, { mode: 'MANUAL', triggerNodeId: 'log' })
      .expect(400);
    expect(badTrigger.body.error.code).toBe('INVALID_TRIGGER_NODE');
    await as(viewerToken)
      .post(`/workflows/${published.id}/execute`, { mode: 'MANUAL' })
      .expect(403);
  });

  it('cancels queued executions at once and refuses finished ones', async () => {
    const workflow = await createWorkflow(true);
    const started = await as(ownerToken)
      .post(`/workflows/${workflow.id}/execute`, { mode: 'MANUAL' })
      .expect(202);
    const id = started.body.data.executionId as string;

    const cancelled = await as(ownerToken).post(`/executions/${id}/cancel`).expect(202);
    expect(cancelled.body.data.status).toBe('CANCELLED');
    expect(await queue.getJob(executionJobId(id))).toBeUndefined();
    await as(ownerToken).post(`/executions/${id}/cancel`).expect(202); // idempotent
    expect(await db.execution.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'CANCELLED',
    });

    await db.execution.update({ where: { id }, data: { status: 'SUCCESS' } });
    const finished = await as(ownerToken).post(`/executions/${id}/cancel`).expect(409);
    expect(finished.body.error.code).toBe('EXECUTION_FINISHED');
    await as(viewerToken).post(`/executions/${id}/cancel`).expect(403);
  });

  it('retries a failed execution, copying only successful nodes', async () => {
    const workflow = await createWorkflow(true);
    const started = await as(ownerToken)
      .post(`/workflows/${workflow.id}/execute`, { mode: 'MANUAL', input: { n: 1 } })
      .expect(202);
    const id = started.body.data.executionId as string;
    const notYet = await as(ownerToken).post(`/executions/${id}/retry`).expect(409);
    expect(notYet.body.error.code).toBe('EXECUTION_NOT_RETRYABLE');

    // What the worker leaves after the Log node fails.
    await db.execution.update({
      where: { id },
      data: { status: 'FAILED', errorCode: 'NODE_ERROR', finishedAt: new Date() },
    });
    await db.nodeExecution.createMany({
      data: [
        {
          executionId: id,
          nodeId: 'start',
          nodeType: 'manualTrigger',
          status: 'SUCCESS',
          attempt: 1,
          output: { n: 1 },
          branches: ['main'],
          outputBranch: 'main',
        },
        {
          executionId: id,
          nodeId: 'log',
          nodeType: 'logMessage',
          status: 'FAILED',
          attempt: 1,
          error: { code: 'NODE_ERROR', message: 'boom' },
        },
      ],
    });
    const original = await db.nodeExecution.findFirstOrThrow({
      where: { executionId: id, nodeId: 'start' },
    });

    const retried = await as(ownerToken).post(`/executions/${id}/retry`).expect(202);
    const retryId = retried.body.data.executionId as string;
    expect(await db.execution.findUniqueOrThrow({ where: { id: retryId } })).toMatchObject({
      mode: 'RETRY',
      status: 'QUEUED',
      retryOfId: id,
      triggerData: { n: 1 },
    });
    const copied = await db.nodeExecution.findMany({ where: { executionId: retryId } });
    expect(copied).toHaveLength(1);
    expect(copied[0]).toMatchObject({
      nodeId: 'start',
      status: 'SUCCESS',
      output: { n: 1 },
      copiedFromId: original.id,
    });
    expect(await queue.getJob(executionJobId(retryId))).toBeDefined();
  });

  it('lists, shows, and pages executions, node results and logs', async () => {
    const workflow = await createWorkflow(true);
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const response = await as(ownerToken)
        .post(`/workflows/${workflow.id}/execute`, { mode: 'MANUAL', input: { i } })
        .expect(202);
      ids.push(response.body.data.executionId);
    }
    const [first, , last] = ids as [string, string, string];
    await db.execution.update({ where: { id: first }, data: { status: 'SUCCESS', eventSeq: 7 } });
    await db.nodeExecution.createMany({
      data: [
        {
          executionId: first,
          nodeId: 'start',
          nodeType: 'manualTrigger',
          status: 'SUCCESS',
          attempt: 1,
          output: { i: 0 },
          branches: ['main'],
          outputBranch: 'main',
        },
        {
          executionId: first,
          nodeId: 'log',
          nodeType: 'logMessage',
          status: 'SUCCESS',
          attempt: 1,
          output: { i: 0 },
          branches: ['main'],
          outputBranch: 'main',
        },
      ],
    });
    await db.executionLog.createMany({
      data: [
        { executionId: first, nodeId: 'log', level: 'DEBUG', message: 'detail' },
        { executionId: first, nodeId: 'log', level: 'INFO', message: 'hello' },
        { executionId: first, nodeId: 'log', level: 'ERROR', message: 'bad' },
      ],
    });

    const page1 = await as(ownerToken)
      .get(`/executions?workflowId=${workflow.id}&limit=2`)
      .expect(200);
    expect(page1.body.data.map((item: { id: string }) => item.id)).toEqual([last, ids[1]]);
    expect(page1.body.meta.hasMore).toBe(true);
    const page2 = await as(ownerToken)
      .get(`/executions?workflowId=${workflow.id}&limit=2&cursor=${page1.body.meta.nextCursor}`)
      .expect(200);
    expect(page2.body.data.map((item: { id: string }) => item.id)).toEqual([first]);
    expect(page2.body.meta).toEqual({ hasMore: false, nextCursor: null });
    const successOnly = await as(viewerToken)
      .get(`/executions?workflowId=${workflow.id}&status=SUCCESS`)
      .expect(200);
    expect(successOnly.body.data).toHaveLength(1);
    expect(successOnly.body.data[0]).toMatchObject({
      workflow: { id: workflow.id },
      versionNumber: 1,
      mode: 'MANUAL',
    });

    const details = await as(viewerToken).get(`/executions/${first}`).expect(200);
    expect(details.body.data).toMatchObject({
      id: first,
      status: 'SUCCESS',
      eventSeq: 7,
      triggerData: { i: 0 },
      graph: { nodes: [{ id: 'start' }, { id: 'log' }] },
    });
    expect(details.body.data.nodes[1]).toMatchObject({
      nodeId: 'log',
      outputPreview: '{"i":0}',
      outputBranch: 'main',
    });

    const node = await as(viewerToken).get(`/executions/${first}/nodes/log`).expect(200);
    expect(node.body.data).toMatchObject({ input: { i: 0 }, output: { i: 0 }, branches: ['main'] });
    await as(viewerToken).get(`/executions/${first}/nodes/missing`).expect(404);

    const logs = await as(viewerToken)
      .get(`/executions/${first}/logs?level=INFO&limit=1`)
      .expect(200);
    expect(logs.body.data.map((log: { message: string }) => log.message)).toEqual(['hello']);
    const more = await as(viewerToken)
      .get(`/executions/${first}/logs?level=INFO&limit=1&cursor=${logs.body.meta.nextCursor}`)
      .expect(200);
    expect(more.body.data.map((log: { message: string }) => log.message)).toEqual(['bad']);

    // Someone outside the workspace cannot see it (the guard hides that the workspace exists).
    await request(app.getHttpServer())
      .get(`${base}/executions/${first}`)
      .auth(outsiderToken, { type: 'bearer' })
      .expect(404);
  });
});
