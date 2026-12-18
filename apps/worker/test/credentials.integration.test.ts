import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type Prisma, PrismaClient } from '@flowforge/database';
import type { Mailer } from '@flowforge/node-sdk';
import {
  decryptParts,
  type Env,
  encryptParts,
  encryptSecret,
  executionJobId,
  keyring,
  parseEnv,
  secretKeyVersion,
} from '@flowforge/server-common';
import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isPublicAddress, NodeSafeHttpClient } from '../src/adapters/safe-http/index.js';
import { MAILER } from '../src/credentials/tokens.js';
import { SAFE_HTTP_CLIENT } from '../src/executions/executions.module.js';
import { EXECUTIONS_QUEUE } from '../src/executions/queue.provider.js';
import { ENV } from '../src/infrastructure.module.js';
import { reencryptAll } from '../src/maintenance/reencrypt.js';
import { WorkerModule } from '../src/worker.module.js';

const enabled = process.env['RUN_INTEGRATION'] === '1';
const runId = randomUUID().slice(0, 8);
// Known values the test searches for after the runs (roadmap Phase 12 acceptance).
const TOKEN = `tok_${randomBytes(12).toString('hex')}`;
const SMTP_PASSWORD = `smtp_${randomBytes(12).toString('hex')}`;

function node(
  id: string,
  type: string,
  config: Record<string, unknown> = {},
  credentials: Record<string, string> = {},
) {
  return {
    id,
    type,
    typeVersion: 1,
    name: id,
    position: { x: 0, y: 0 },
    config,
    credentials,
    settings: {},
  };
}
const edge = (source: string, target: string) => ({
  id: `${source}-${target}`,
  source,
  target,
  sourceHandle: 'main',
  targetHandle: 'main',
});

describe.skipIf(!enabled)('credentials in runs, with MySQL and Redis', () => {
  let app: INestApplicationContext;
  let db: PrismaClient;
  let redis: Redis;
  let queue: Queue;
  let env: Env;
  let server: Server;
  let baseUrl: string;
  let userId: string;
  let workspaceId: string;
  const sent: { smtp: Record<string, string>; message: unknown }[] = [];

  beforeAll(async () => {
    // Echoes the request headers, so the token comes back in the response body.
    server = createServer((req, res) =>
      res
        .writeHead(200, {
          'content-type': 'application/json',
          'x-echo-auth': String(req.headers.authorization),
        })
        .end(JSON.stringify({ headers: req.headers })),
    );
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    env = parseEnv({ ...process.env, LOG_LEVEL: 'fatal', QUEUE_PREFIX: `fftest:${runId}` });
    if (!new URL(env.DATABASE_URL).pathname.endsWith('_test'))
      throw new Error('Use a dedicated _test database.');
    const mailer: Mailer = {
      send: async (smtp, message) => {
        sent.push({ smtp, message });
        // A server that quotes the password back, to prove the output is redacted.
        return { messageId: `<id-${smtp['password']}>`, accepted: message.to, rejected: [] };
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(ENV)
      .useValue(env)
      .overrideProvider(SAFE_HTTP_CLIENT)
      .useValue(
        new NodeSafeHttpClient({
          isAllowedAddress: (address) => address === '127.0.0.1' || isPublicAddress(address),
        }),
      )
      .overrideProvider(MAILER)
      .useValue({ ...mailer, verify: async () => ({ ok: true, message: 'ok' }) })
      .compile();
    app = await moduleRef.init();
    db = app.get(PrismaClient);
    redis = app.get(Redis);
    queue = app.get(EXECUTIONS_QUEUE);
    userId = (
      await db.user.create({
        data: { email: `cred-${runId}@example.test`, name: 'Credential test', passwordHash: 'x' },
      })
    ).id;
    workspaceId = (
      await db.workspace.create({
        data: { name: `Credentials ${runId}`, slug: `cred-${runId}`, createdById: userId },
      })
    ).id;
  }, 60_000);

  afterAll(async () => {
    if (db && workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
    if (db && userId) await db.user.deleteMany({ where: { id: userId } });
    await queue?.obliterate({ force: true }).catch(() => undefined);
    await app?.close();
    server?.closeAllConnections();
    await new Promise((done) => server?.close(done));
  }, 30_000);

  async function credential(type: string, data: Record<string, string>, ring = keyring(env)) {
    return db.credential.create({
      data: {
        workspaceId,
        name: `${type} ${randomUUID()}`,
        type,
        createdById: userId,
        ...encryptParts(JSON.stringify(data), ring),
      },
    });
  }

  async function run(nodes: ReturnType<typeof node>[], edges: ReturnType<typeof edge>[]) {
    const graph = { schemaVersion: 1, nodes, edges } as unknown as Prisma.InputJsonValue;
    const workflow = await db.workflow.create({
      data: { workspaceId, name: `Secret ${randomUUID()}`, draftGraph: graph, status: 'ACTIVE' },
    });
    const version = await db.workflowVersion.create({
      data: { workflowId: workflow.id, versionNumber: 1, graph, graphSchemaVersion: 1 },
    });
    const execution = await db.execution.create({
      data: {
        workspaceId,
        workflowId: workflow.id,
        workflowVersionId: version.id,
        mode: 'MANUAL',
        status: 'QUEUED',
        triggerNodeId: nodes[0]!.id,
        triggerData: {},
        triggeredById: userId,
        queuedAt: new Date(),
      },
    });
    await queue.add('run', { executionId: execution.id }, { jobId: executionJobId(execution.id) });
    const deadline = Date.now() + 15_000;
    for (;;) {
      const row = await db.execution.findUniqueOrThrow({ where: { id: execution.id } });
      if (['SUCCESS', 'FAILED'].includes(row.status)) return row;
      if (Date.now() > deadline) throw new Error(`Execution is still ${row.status}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** Every place a run leaves data: MySQL rows of the execution and every Redis key of this test. */
  async function storedText(executionId: string): Promise<string> {
    const parts: unknown[] = [
      await db.execution.findUniqueOrThrow({ where: { id: executionId } }),
      await db.nodeExecution.findMany({ where: { executionId } }),
      await db.executionLog.findMany({ where: { executionId } }),
    ];
    for (const key of await redis.keys(`fftest:${runId}*`)) {
      const type = await redis.type(key);
      if (type === 'string') parts.push(await redis.get(key));
      else if (type === 'hash') parts.push(await redis.hgetall(key));
      else if (type === 'list') parts.push(await redis.lrange(key, 0, -1));
      else if (type === 'zset') parts.push(await redis.zrange(key, 0, -1));
      else if (type === 'set') parts.push(await redis.smembers(key));
      else if (type === 'stream') parts.push(await redis.xrange(key, '-', '+'));
    }
    return JSON.stringify(parts, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    );
  }

  it('uses a bearer token without leaking it into outputs, logs, errors or Redis', async () => {
    const bearer = await credential('httpBearer', { token: TOKEN });
    const row = await run(
      [
        node('start', 'manualTrigger'),
        node(
          'call',
          'httpRequest',
          {
            method: 'GET',
            url: `${baseUrl}/echo`,
            headers: {},
            query: {},
            body: '',
            responseType: 'json',
          },
          { auth: bearer.id },
        ),
        node('log', 'logMessage', {
          level: 'info',
          message: 'Server saw {{ $input.body.headers.authorization }}',
        }),
      ],
      [edge('start', 'call'), edge('call', 'log')],
    );
    expect(row.status).toBe('SUCCESS');
    const call = await db.nodeExecution.findFirstOrThrow({
      where: { executionId: row.id, nodeId: 'call' },
    });
    // The server did receive the token; what was stored shows it redacted.
    expect(call.output).toMatchObject({
      body: { headers: { authorization: 'Bearer [REDACTED]' } },
    });
    const logs = await db.executionLog.findMany({ where: { executionId: row.id } });
    expect(logs.map((log) => log.message)).toContain('Server saw Bearer [REDACTED]');
    expect(await storedText(row.id)).not.toContain(TOKEN);
    expect(
      (await db.credential.findUniqueOrThrow({ where: { id: bearer.id } })).lastUsedAt,
    ).not.toBeNull();
  });

  it('sends email with an SMTP credential and redacts the password from the output', async () => {
    const smtp = await credential('smtp', {
      host: 'smtp.example.com',
      port: '587',
      secure: 'false',
      username: 'bot',
      password: SMTP_PASSWORD,
      fromAddress: 'bot@example.com',
    });
    const row = await run(
      [
        node('start', 'manualTrigger'),
        node(
          'mail',
          'sendEmail',
          { to: 'ada@example.com', subject: 'Hello', text: 'Hi' },
          { smtp: smtp.id },
        ),
      ],
      [edge('start', 'mail')],
    );
    expect(row.status).toBe('SUCCESS');
    expect(sent.at(-1)).toMatchObject({
      smtp: { password: SMTP_PASSWORD, host: 'smtp.example.com' },
      message: { from: 'bot@example.com', to: ['ada@example.com'], subject: 'Hello', text: 'Hi' },
    });
    const mail = await db.nodeExecution.findFirstOrThrow({
      where: { executionId: row.id, nodeId: 'mail' },
    });
    expect(mail.output).toMatchObject({
      messageId: '<id-[REDACTED]>',
      accepted: ['ada@example.com'],
    });
    expect(await storedText(row.id)).not.toContain(SMTP_PASSWORD);
  });

  it('refuses a credential of another workspace', async () => {
    const otherWorkspace = await db.workspace.create({
      data: { name: `Other ${runId}`, slug: `cred-other-${runId}`, createdById: userId },
    });
    const foreign = await db.credential.create({
      data: {
        workspaceId: otherWorkspace.id,
        name: 'foreign',
        type: 'httpBearer',
        ...encryptParts(JSON.stringify({ token: TOKEN }), keyring(env)),
      },
    });
    const row = await run(
      [
        node('start', 'manualTrigger'),
        node(
          'call',
          'httpRequest',
          {
            method: 'GET',
            url: `${baseUrl}/echo`,
            headers: {},
            query: {},
            body: '',
            responseType: 'json',
          },
          { auth: foreign.id },
        ),
      ],
      [edge('start', 'call')],
    );
    expect(row).toMatchObject({ status: 'FAILED', errorCode: 'CREDENTIAL_NOT_FOUND' });
    await db.workspace.delete({ where: { id: otherWorkspace.id } });
  });

  it('re-encrypts credentials and webhook secrets when the key is rotated', async () => {
    const oldRing = keyring(env);
    const cred = await credential('httpBearer', { token: 'rotate-me-1234' }, oldRing);
    const workflow = await db.workflow.create({
      data: { workspaceId, name: `Hook ${randomUUID()}`, draftGraph: {}, status: 'ACTIVE' },
    });
    const hook = await db.webhookEndpoint.create({
      data: {
        publicId: randomBytes(16).toString('hex'),
        workspaceId,
        workflowId: workflow.id,
        nodeId: 'hook',
        signingSecretEncrypted: encryptSecret('whsec_rotate', oldRing),
      },
    });
    const oldKey = oldRing.keys.get(oldRing.current)!.toString('base64');
    const newRing = keyring({
      ...env,
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      ENCRYPTION_KEY_VERSION: oldRing.current + 1,
      ENCRYPTION_PREVIOUS_KEYS: `${oldRing.current}:${oldKey}`,
    });
    const first = await reencryptAll(db, newRing);
    expect(first.credentials).toBeGreaterThanOrEqual(1);
    expect(first.webhookSecrets).toBeGreaterThanOrEqual(1);
    expect(await reencryptAll(db, newRing)).toEqual({ credentials: 0, webhookSecrets: 0 });

    // Readable with the new key alone, so the old one can be dropped.
    const onlyNew = {
      current: newRing.current,
      keys: new Map([[newRing.current, newRing.keys.get(newRing.current)!]]),
    };
    const stored = await db.credential.findUniqueOrThrow({ where: { id: cred.id } });
    expect(stored.keyVersion).toBe(newRing.current);
    expect(JSON.parse(decryptParts(stored, onlyNew))).toEqual({ token: 'rotate-me-1234' });
    const storedHook = await db.webhookEndpoint.findUniqueOrThrow({ where: { id: hook.id } });
    expect(secretKeyVersion(storedHook.signingSecretEncrypted)).toBe(newRing.current);

    // Put everything back on the environment's key for the other suites.
    await reencryptAll(db, { current: oldRing.current, keys: new Map([...newRing.keys]) });
  });
});
