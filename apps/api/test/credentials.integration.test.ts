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
import { EXECUTIONS_QUEUE } from '../src/modules/executions/queue.provider.js';
import { MailService } from '../src/modules/mail/mail.service.js';

const enabled = process.env['RUN_INTEGRATION'] === '1';
const runId = randomUUID().slice(0, 8);
const origin = 'http://localhost:5173';
const v1 = '/api/v1';

const SECRET = 'cred-secret-' + randomUUID();

function graphUsing(credentialId: string) {
  return {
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
        id: 'call',
        type: 'httpRequest',
        typeVersion: 1,
        name: 'Call',
        position: { x: 0, y: 100 },
        config: {
          method: 'GET',
          url: 'https://example.com',
          headers: {},
          query: {},
          body: '',
          responseType: 'json',
        },
        credentials: { auth: credentialId },
        settings: {},
      },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'call', sourceHandle: 'main', targetHandle: 'main' },
    ],
  };
}

describe.skipIf(!enabled)('credentials API with MySQL and Redis', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let queue: Queue;
  const users: string[] = [];
  let ownerToken: string;
  let viewerToken: string;
  let base: string;

  const server = () => app.getHttpServer();
  const authed = (token: string, method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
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
    const owner = await register('cred-owner');
    const viewer = await register('cred-viewer');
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

  it('creates, reads, updates and deletes credentials without returning secrets', async () => {
    const created = await authed(ownerToken, 'post', '/credentials')
      .send({ name: 'Billing API', type: 'httpBearer', data: { token: SECRET } })
      .expect(201);
    const id = created.body.data.id as string;
    expect(created.body.data).toMatchObject({
      name: 'Billing API',
      type: 'httpBearer',
      lastUsedAt: null,
    });
    const row = await db.credential.findUniqueOrThrow({ where: { id } });
    expect(JSON.stringify(row)).not.toContain(SECRET);
    expect(row.keyVersion).toBe(1);

    const responses = [
      created,
      await authed(ownerToken, 'get', '/credentials').expect(200),
      await authed(viewerToken, 'get', `/credentials/${id}`).expect(200),
      await authed(ownerToken, 'patch', `/credentials/${id}`).send({ name: 'Billing' }).expect(200),
    ];
    const detail = responses[2]!.body.data;
    expect(detail.fields).toEqual([{ name: 'token', isSet: true }]);
    expect(detail.usedBy).toEqual([]);
    for (const response of responses) expect(JSON.stringify(response.body)).not.toContain(SECRET);

    // Changing one field keeps the others; the audit records field names only.
    const smtp = await authed(ownerToken, 'post', '/credentials')
      .send({
        name: 'Mail',
        type: 'smtp',
        data: {
          host: 'smtp.example.com',
          port: 587,
          password: SECRET,
          fromAddress: 'bot@example.com',
        },
      })
      .expect(201);
    await authed(ownerToken, 'patch', `/credentials/${smtp.body.data.id}`)
      .send({ data: { host: 'mail.example.com' } })
      .expect(200);
    const smtpDetail = await authed(ownerToken, 'get', `/credentials/${smtp.body.data.id}`).expect(
      200,
    );
    expect(smtpDetail.body.data.fields).toContainEqual({ name: 'password', isSet: true });
    const audit = await db.auditLog.findMany({ where: { targetId: smtp.body.data.id } });
    expect(audit.map((entry) => entry.action).sort()).toEqual([
      'credential.created',
      'credential.updated',
    ]);
    expect(JSON.stringify(audit.map((entry) => entry.metadata))).not.toContain(SECRET);

    await authed(viewerToken, 'post', '/credentials')
      .send({ name: 'x', type: 'httpBearer', data: { token: 'abcd' } })
      .expect(403);
    await authed(ownerToken, 'delete', `/credentials/${id}`).expect(204);
    await authed(ownerToken, 'get', `/credentials/${id}`).expect(404);
  });

  it('validates types, fields and names', async () => {
    const code = (response: request.Response) => response.body.error.code as string;
    expect(
      code(
        await authed(ownerToken, 'post', '/credentials')
          .send({ name: 'a', type: 'ftp', data: {} })
          .expect(400),
      ),
    ).toBe('UNKNOWN_CREDENTIAL_TYPE');
    const invalid = await authed(ownerToken, 'post', '/credentials')
      .send({
        name: 'a',
        type: 'smtp',
        data: { host: 'h', port: 99999, password: SECRET, fromAddress: 'nope' },
      })
      .expect(400);
    expect(code(invalid)).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(invalid.body)).not.toContain(SECRET);
    await authed(ownerToken, 'post', '/credentials')
      .send({ name: 'Same', type: 'httpBearer', data: { token: 'abcd' } })
      .expect(201);
    expect(
      code(
        await authed(ownerToken, 'post', '/credentials')
          .send({ name: 'Same', type: 'httpBearer', data: { token: 'efgh' } })
          .expect(409),
      ),
    ).toBe('CREDENTIAL_NAME_TAKEN');
  });

  it('refuses to delete a credential in use, and checks slots on publish', async () => {
    const bearer = await authed(ownerToken, 'post', '/credentials')
      .send({ name: 'In use', type: 'httpBearer', data: { token: 'abcd1234' } })
      .expect(201);
    const smtp = await authed(ownerToken, 'post', '/credentials')
      .send({
        name: 'Wrong type',
        type: 'smtp',
        data: { host: 'h', port: '25', fromAddress: 'a@b.co' },
      })
      .expect(201);
    const workflow = await authed(ownerToken, 'post', '/workflows')
      .send({ name: `Uses ${randomUUID()}`, graph: graphUsing(bearer.body.data.id) })
      .expect(201);
    const conflict = await authed(
      ownerToken,
      'delete',
      `/credentials/${bearer.body.data.id}`,
    ).expect(409);
    expect(conflict.body.error).toMatchObject({
      code: 'CREDENTIAL_IN_USE',
      details: {
        workflows: [{ workflowId: workflow.body.data.id, name: workflow.body.data.name }],
      },
    });

    const wrong = await authed(ownerToken, 'post', '/workflows')
      .send({ name: `Wrong ${randomUUID()}`, graph: graphUsing(smtp.body.data.id) })
      .expect(201);
    const refused = await authed(ownerToken, 'post', `/workflows/${wrong.body.data.id}/publish`)
      .send({ expectedRevision: wrong.body.data.draftRevision })
      .expect(422);
    expect(JSON.stringify(refused.body.error.details.issues)).toContain('INVALID_CREDENTIAL');
    await authed(ownerToken, 'post', `/workflows/${workflow.body.data.id}/publish`)
      .send({ expectedRevision: workflow.body.data.draftRevision })
      .expect(201);
  });

  it('tests SMTP in the worker only; HTTP types are not testable', async () => {
    const bearer = await authed(ownerToken, 'post', '/credentials')
      .send({ name: 'Not testable', type: 'httpBearer', data: { token: 'abcd1234' } })
      .expect(201);
    const result = await authed(
      ownerToken,
      'post',
      `/credentials/${bearer.body.data.id}/test`,
    ).expect(200);
    expect(result.body.data).toMatchObject({ ok: false, testable: false });
  });

  it('serves the node and credential type catalog (N1, N2)', async () => {
    const nodes = await request(server())
      .get(v1 + '/node-types')
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    const email = nodes.body.data.find((item: { type: string }) => item.type === 'sendEmail');
    expect(email).toMatchObject({
      category: 'action',
      credentialSlots: [{ name: 'smtp', types: ['smtp'] }],
    });
    expect(email.configSchema).toMatchObject({ type: 'object' });
    const types = await request(server())
      .get(v1 + '/credential-types')
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    expect(types.body.data.map((item: { type: string }) => item.type)).toEqual([
      'smtp',
      'httpBasic',
      'httpBearer',
      'httpHeader',
    ]);
    await request(server())
      .get(v1 + '/credential-types')
      .expect(401);
  });
});
