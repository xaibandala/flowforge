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
import { signWebhook } from '../src/modules/webhooks/webhook-signature.js';

const enabled = process.env['RUN_INTEGRATION'] === '1';
const runId = randomUUID().slice(0, 8);
const origin = 'http://localhost:5173';
const v1 = '/api/v1';

function graphWith(webhookConfig: Record<string, unknown>, message = 'got it') {
  return {
    schemaVersion: 1,
    nodes: [
      {
        id: 'hook',
        type: 'webhookTrigger',
        typeVersion: 1,
        name: 'Order webhook',
        position: { x: 0, y: 0 },
        config: { method: 'POST', requireSignature: true, ...webhookConfig },
        credentials: {},
        settings: {},
      },
      {
        id: 'log',
        type: 'logMessage',
        typeVersion: 1,
        name: 'Log',
        position: { x: 0, y: 100 },
        config: { level: 'info', message },
        credentials: {},
        settings: {},
      },
    ],
    edges: [
      { id: 'e1', source: 'hook', target: 'log', sourceHandle: 'main', targetHandle: 'main' },
    ],
  };
}

describe.skipIf(!enabled)('webhooks with MySQL and Redis', () => {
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
    queue = app.get(EXECUTIONS_QUEUE);
    const owner = await register('hook-owner');
    const viewer = await register('hook-viewer');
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

  /** Publishes a webhook workflow, activates it, and returns its endpoint. */
  async function activeWebhook(config: Record<string, unknown> = {}) {
    const created = await authed(ownerToken, 'post', '/workflows')
      .send({ name: `Hook ${randomUUID()}`, graph: graphWith(config) })
      .expect(201);
    const id = created.body.data.id as string;
    await authed(ownerToken, 'post', `/workflows/${id}/publish`)
      .send({ expectedRevision: created.body.data.draftRevision })
      .expect(201);
    const listed = await authed(ownerToken, 'get', `/workflows/${id}/webhooks`).expect(200);
    const endpoint = listed.body.data[0] as {
      url: string;
      signingSecret: string;
      isActive: boolean;
    };
    return { id, endpoint, path: new URL(endpoint.url).pathname };
  }

  function signedPost(
    path: string,
    secret: string,
    payload: string,
    timestamp = Math.floor(Date.now() / 1000),
  ) {
    return request(server())
      .post(path)
      .set('Content-Type', 'application/json')
      .set('X-FlowForge-Timestamp', String(timestamp))
      .set('X-FlowForge-Signature', signWebhook(secret, timestamp, payload))
      .send(payload);
  }

  it('accepts a signed request only while the workflow is active', async () => {
    const { id, endpoint, path } = await activeWebhook();
    expect(endpoint.url).toMatch(/^http:\/\/localhost:5173\/api\/v1\/webhooks\/[\w-]{32}$/);
    expect(endpoint.signingSecret).toMatch(/^whsec_/);
    expect(endpoint.isActive).toBe(false);
    const viewerList = await authed(viewerToken, 'get', `/workflows/${id}/webhooks`).expect(200);
    expect(viewerList.body.data[0].signingSecret).toBeUndefined();

    const payload = JSON.stringify({ order: 42 });
    await signedPost(path, endpoint.signingSecret, payload).expect(404); // not active yet
    await authed(viewerToken, 'post', `/workflows/${id}/activate`).expect(403);
    const activated = await authed(ownerToken, 'post', `/workflows/${id}/activate`).expect(200);
    expect(activated.body.data.status).toBe('ACTIVE');
    await authed(ownerToken, 'post', `/workflows/${id}/activate`).expect(200); // idempotent

    const accepted = await signedPost(`${path}?source=shop`, endpoint.signingSecret, payload)
      .set('Authorization', 'Bearer should-not-be-stored')
      .expect(202);
    const execution = await db.execution.findUniqueOrThrow({
      where: { id: accepted.body.data.executionId },
    });
    expect(execution).toMatchObject({
      mode: 'WEBHOOK',
      status: 'QUEUED',
      triggerNodeId: 'hook',
      priority: 2,
      triggeredById: null,
    });
    const trigger = execution.triggerData as {
      body: unknown;
      query: unknown;
      headers: Record<string, string>;
    };
    expect(trigger.body).toEqual({ order: 42 });
    expect(trigger.query).toEqual({ source: 'shop' });
    expect(trigger.headers['content-type']).toBe('application/json');
    expect(trigger.headers['authorization']).toBeUndefined();
    expect(trigger.headers['x-flowforge-signature']).toBeUndefined();
    expect(await queue.getJob(executionJobId(execution.id))).toBeDefined();

    const deactivated = await authed(ownerToken, 'post', `/workflows/${id}/deactivate`).expect(200);
    expect(deactivated.body.data.status).toBe('INACTIVE');
    await signedPost(path, endpoint.signingSecret, payload).expect(404);
  });

  it('returns the documented error for each bad request', async () => {
    const { id, endpoint, path } = await activeWebhook();
    await authed(ownerToken, 'post', `/workflows/${id}/activate`).expect(200);
    const payload = '{"order":1}';
    const now = Math.floor(Date.now() / 1000);
    const code = (response: request.Response) => response.body.error.code as string;

    expect(code(await signedPost(path, 'whsec_wrong', payload).expect(401))).toBe(
      'INVALID_SIGNATURE',
    );
    expect(
      code(await signedPost(path, endpoint.signingSecret, payload, now - 600).expect(401)),
    ).toBe('TIMESTAMP_OUT_OF_RANGE');
    const unsigned = await request(server()).post(path).send({ order: 1 }).expect(401);
    expect(code(unsigned)).toBe('TIMESTAMP_OUT_OF_RANGE');
    const tampered = await request(server())
      .post(path)
      .set('Content-Type', 'application/json')
      .set('X-FlowForge-Timestamp', String(now))
      .set('X-FlowForge-Signature', signWebhook(endpoint.signingSecret, now, payload))
      .send('{"order":999}')
      .expect(401);
    expect(code(tampered)).toBe('INVALID_SIGNATURE');

    const big = await signedPost(
      path,
      endpoint.signingSecret,
      JSON.stringify({ x: 'a'.repeat(1024 * 1024) }),
    ).expect(413);
    expect(code(big)).toBe('PAYLOAD_TOO_LARGE');
    expect(code(await request(server()).get(path).expect(405))).toBe('METHOD_NOT_ALLOWED');
    expect(
      code(
        await request(server())
          .post(`${v1}/webhooks/${'x'.repeat(32)}`)
          .expect(404),
      ),
    ).toBe('NOT_FOUND');
    expect(await db.execution.count({ where: { workflowId: id } })).toBe(0);
  });

  it('creates one execution per Idempotency-Key', async () => {
    const { id, endpoint, path } = await activeWebhook();
    await authed(ownerToken, 'post', `/workflows/${id}/activate`).expect(200);
    const send = () =>
      signedPost(path, endpoint.signingSecret, '{"order":7}').set('Idempotency-Key', 'order-7');
    const first = await send().expect(202);
    const second = await send().expect(202);
    expect(second.body.data.executionId).toBe(first.body.data.executionId);
    const other = await signedPost(path, endpoint.signingSecret, '{"order":7}')
      .set('Idempotency-Key', 'order-8')
      .expect(202);
    expect(other.body.data.executionId).not.toBe(first.body.data.executionId);
    expect(await db.execution.count({ where: { workflowId: id } })).toBe(2);
  });

  it('keeps the URL and secret across republishing; rotation replaces the secret', async () => {
    const { id, endpoint, path } = await activeWebhook();
    await authed(ownerToken, 'post', `/workflows/${id}/activate`).expect(200);
    const draft = await authed(ownerToken, 'get', `/workflows/${id}`).expect(200);
    const updated = await authed(ownerToken, 'patch', `/workflows/${id}`)
      .send({ expectedRevision: draft.body.data.draftRevision, graph: graphWith({}, 'changed') })
      .expect(200);
    await authed(ownerToken, 'post', `/workflows/${id}/publish`)
      .send({
        expectedRevision: updated.body.data.data?.draftRevision ?? updated.body.data.draftRevision,
      })
      .expect(201);
    const after = await authed(ownerToken, 'get', `/workflows/${id}/webhooks`).expect(200);
    expect(after.body.data[0]).toMatchObject({
      url: endpoint.url,
      signingSecret: endpoint.signingSecret,
      isActive: true,
    });

    const rotated = await authed(
      ownerToken,
      'post',
      `/workflows/${id}/webhooks/hook/rotate-secret`,
    ).expect(200);
    const secret = rotated.body.data.signingSecret as string;
    expect(secret).not.toBe(endpoint.signingSecret);
    await signedPost(path, endpoint.signingSecret, '{}').expect(401);
    await signedPost(path, secret, '{}').expect(202);
    await authed(viewerToken, 'post', `/workflows/${id}/webhooks/hook/rotate-secret`).expect(403);
  });

  it('accepts unsigned form posts when the node does not require a signature', async () => {
    const { id, path } = await activeWebhook({ requireSignature: false, method: 'PUT' });
    await authed(ownerToken, 'post', `/workflows/${id}/activate`).expect(200);
    const response = await request(server())
      .put(path)
      .type('form')
      .send({ name: 'Ada', plan: 'pro' })
      .expect(202);
    const execution = await db.execution.findUniqueOrThrow({
      where: { id: response.body.data.executionId },
    });
    expect((execution.triggerData as { body: unknown }).body).toEqual({ name: 'Ada', plan: 'pro' });
  });
});
