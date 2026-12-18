import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type Prisma, PrismaClient } from '@flowforge/database';
import {
  CANCEL_CHANNEL,
  type ExecutionJob,
  executionJobId,
  parseEnv,
} from '@flowforge/server-common';
import type { WorkflowGraph } from '@flowforge/shared-types';
import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isPublicAddress, NodeSafeHttpClient } from '../src/adapters/safe-http/index.js';
import { WORKER_TIMINGS, type WorkerTimings } from '../src/executions/execution.processor.js';
import { SAFE_HTTP_CLIENT } from '../src/executions/executions.module.js';
import { EXECUTIONS_QUEUE } from '../src/executions/queue.provider.js';
import { ReconciliationService } from '../src/executions/reconciliation.service.js';
import { ENV } from '../src/infrastructure.module.js';
import { WorkerModule } from '../src/worker.module.js';

const enabled = process.env['RUN_INTEGRATION'] === '1';
const runId = randomUUID().slice(0, 8);

const timings: WorkerTimings = {
  lockDurationMs: 2_000,
  stalledIntervalMs: 1_000,
  reconcileEveryMs: 3_600_000,
  queuedGraceMs: 0,
};

type NodeSpec = [id: string, type: string, config?: Record<string, unknown>, settings?: object];
type EdgeSpec = [source: string, target: string, sourceHandle?: string];

function graphOf(nodes: NodeSpec[], edges: EdgeSpec[]): WorkflowGraph {
  return {
    schemaVersion: 1,
    nodes: nodes.map(([id, type, config = {}, settings = {}], index) => ({
      id,
      type,
      typeVersion: 1,
      name: id,
      position: { x: 0, y: index * 100 },
      config,
      credentials: {},
      settings,
    })),
    edges: edges.map(([source, target, sourceHandle = 'main'], index) => ({
      id: `e${index}`,
      source,
      target,
      sourceHandle,
      targetHandle: 'main',
    })),
  } as WorkflowGraph;
}

describe.skipIf(!enabled)('executions through BullMQ with MySQL and Redis', () => {
  let app: INestApplicationContext;
  let db: PrismaClient;
  let redis: Redis;
  let queue: Queue<ExecutionJob>;
  let reconciliation: ReconciliationService;
  let server: Server;
  let baseUrl: string;
  let userId: string;
  let workspaceId: string;
  const hits: Record<string, number> = {};

  beforeAll(async () => {
    server = createServer((req, res) => {
      const path = req.url ?? '/';
      hits[path] = (hits[path] ?? 0) + 1;
      if (path === '/slow') {
        const timer = setTimeout(() => res.writeHead(200).end('{"slow":true}'), 5_000);
        res.on('close', () => clearTimeout(timer));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"total":120,"items":[1,2]}');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const env = parseEnv({
      ...process.env,
      LOG_LEVEL: 'fatal',
      QUEUE_PREFIX: `fftest:${runId}`,
    });
    if (!new URL(env.DATABASE_URL).pathname.endsWith('_test'))
      throw new Error('Use a dedicated _test database.');
    const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(ENV)
      .useValue(env)
      .overrideProvider(WORKER_TIMINGS)
      .useValue(timings)
      .overrideProvider(SAFE_HTTP_CLIENT)
      // The real SSRF policy, plus this test's own local server.
      .useValue(
        new NodeSafeHttpClient({
          isAllowedAddress: (address) => address === '127.0.0.1' || isPublicAddress(address),
        }),
      )
      .compile();
    app = await moduleRef.init();
    db = app.get(PrismaClient);
    redis = app.get(Redis);
    queue = app.get(EXECUTIONS_QUEUE);
    reconciliation = app.get(ReconciliationService);

    userId = (
      await db.user.create({
        data: { email: `worker-${runId}@example.test`, name: 'Worker test', passwordHash: 'x' },
      })
    ).id;
    workspaceId = (
      await db.workspace.create({
        data: { name: `Worker ${runId}`, slug: `worker-${runId}`, createdById: userId },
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

  /** Creates a published workflow and a QUEUED execution of it; optionally queues the job. */
  async function createExecution(
    nodes: NodeSpec[],
    edges: EdgeSpec[],
    options: { enqueue?: boolean; status?: 'QUEUED' | 'RUNNING' } = {},
  ): Promise<string> {
    const graph = graphOf(nodes, edges) as unknown as Prisma.InputJsonValue;
    const workflow = await db.workflow.create({
      data: { workspaceId, name: `Flow ${randomUUID()}`, draftGraph: graph, status: 'ACTIVE' },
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
        status: options.status ?? 'QUEUED',
        triggerNodeId: nodes[0]![0],
        triggerData: { orderId: 'A-1' },
        triggeredById: userId,
        queuedAt: new Date(),
      },
    });
    if (options.enqueue ?? true)
      await queue.add(
        'run',
        { executionId: execution.id },
        { jobId: executionJobId(execution.id) },
      );
    return execution.id;
  }

  async function waitFor(id: string, statuses: string[], timeoutMs = 15_000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const row = await db.execution.findUniqueOrThrow({ where: { id } });
      if (statuses.includes(row.status)) return row;
      if (Date.now() > deadline)
        throw new Error(`Execution is ${row.status}, expected ${statuses.join(' or ')}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  const nodesOf = async (id: string) =>
    Object.fromEntries(
      (await db.nodeExecution.findMany({ where: { executionId: id } })).map((node) => [
        node.nodeId,
        node,
      ]),
    );

  const orderFlow = (): [NodeSpec[], EdgeSpec[]] => [
    [
      ['start', 'manualTrigger'],
      [
        'fetch',
        'httpRequest',
        {
          method: 'GET',
          url: `${baseUrl}/orders/{{ $trigger.orderId }}`,
          headers: {},
          query: {},
          body: '',
          responseType: 'json',
        },
      ],
      [
        'big',
        'ifElse',
        {
          mode: 'all',
          conditions: [{ left: '{{ $input.body.total }}', operator: 'greaterThan', right: '100' }],
        },
      ],
      ['log', 'logMessage', { level: 'info', message: 'Big order {{ $trigger.orderId }}' }],
    ],
    [
      ['start', 'fetch'],
      ['fetch', 'big'],
      ['big', 'log', 'true'],
    ],
  ];

  it('runs Manual Trigger → HTTP Request → IF → Log and stores every node result', async () => {
    const [nodes, edges] = orderFlow();
    const id = await createExecution(nodes, edges);
    const execution = await waitFor(id, ['SUCCESS', 'FAILED']);
    expect(execution).toMatchObject({ status: 'SUCCESS', errorCode: null });
    expect(execution.eventSeq).toBeGreaterThan(0);
    expect(execution.durationMs).toBeGreaterThanOrEqual(0);

    const saved = await nodesOf(id);
    expect(Object.values(saved).map((node) => node.status)).toEqual([
      'SUCCESS',
      'SUCCESS',
      'SUCCESS',
      'SUCCESS',
    ]);
    expect(saved['fetch']?.output).toMatchObject({ status: 200, body: { total: 120 } });
    expect(saved['big']).toMatchObject({ outputBranch: 'true', branches: ['true'] });
    expect(hits['/orders/A-1']).toBe(1);
    const logs = await db.executionLog.findMany({ where: { executionId: id, nodeId: 'log' } });
    expect(logs.map((log) => log.message)).toContain('Big order A-1');
  });

  it('recovers an execution whose worker died, without rerunning finished nodes', async () => {
    const [nodes, edges] = orderFlow();
    // The state a killed worker leaves: two nodes done, IF claimed (RUNNING), Log never started.
    const id = await createExecution(nodes, edges, { enqueue: false, status: 'RUNNING' });
    const finished = new Date();
    await db.nodeExecution.createMany({
      data: [
        {
          executionId: id,
          nodeId: 'start',
          nodeType: 'manualTrigger',
          status: 'SUCCESS',
          attempt: 1,
          output: { orderId: 'A-1' },
          branches: ['main'],
          startedAt: finished,
          finishedAt: finished,
        },
        {
          executionId: id,
          nodeId: 'fetch',
          nodeType: 'httpRequest',
          status: 'SUCCESS',
          attempt: 1,
          output: { status: 200, headers: {}, body: { total: 120 } },
          branches: ['main'],
          startedAt: finished,
          finishedAt: finished,
        },
        {
          executionId: id,
          nodeId: 'big',
          nodeType: 'ifElse',
          status: 'RUNNING',
          attempt: 1,
          startedAt: finished,
        },
        { executionId: id, nodeId: 'log', nodeType: 'logMessage' },
      ],
    });
    await db.$executeRaw`UPDATE executions SET started_at = NOW(3), updated_at = NOW(3) - INTERVAL 1 MINUTE WHERE id = ${id}`;
    const before = hits['/orders/A-1'] ?? 0;

    // An ordinary delivery must not take a RUNNING execution (another worker might hold it).
    const plain = await queue.add('run', { executionId: id }, { jobId: `plain-${id}` });
    await expect.poll(() => plain.getState(), { timeout: 10_000 }).toBe('completed');
    expect((await db.execution.findUniqueOrThrow({ where: { id } })).status).toBe('RUNNING');

    const result = await reconciliation.reconcile();
    expect(result.recovered).toContain(id);
    expect((await waitFor(id, ['SUCCESS', 'FAILED'])).status).toBe('SUCCESS');
    const saved = await nodesOf(id);
    expect(saved['big']).toMatchObject({ status: 'SUCCESS', attempt: 2 });
    expect(saved['log']?.status).toBe('SUCCESS');
    expect(hits['/orders/A-1'] ?? 0).toBe(before); // HTTP Request was not called again
  });

  it('requeues a QUEUED execution whose BullMQ job was lost', async () => {
    const [nodes, edges] = orderFlow();
    const id = await createExecution(nodes, edges, { enqueue: false });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await db.execution.findUniqueOrThrow({ where: { id } })).status).toBe('QUEUED');
    const result = await reconciliation.reconcile();
    expect(result.queued).toContain(id);
    expect((await waitFor(id, ['SUCCESS', 'FAILED'])).status).toBe('SUCCESS');
  });

  it('frees the worker during a Delay and resumes on time', async () => {
    const id = await createExecution(
      [
        ['start', 'manualTrigger'],
        ['wait', 'delay', { mode: 'duration', durationMs: 1_500, until: '' }],
        ['after', 'logMessage', { level: 'info', message: 'after the delay' }],
      ],
      [
        ['start', 'wait'],
        ['wait', 'after'],
      ],
    );
    const waiting = await waitFor(id, ['WAITING']);
    expect(waiting.resumeAt).toBeInstanceOf(Date);
    // The run job has finished: no worker slot is held while waiting.
    await expect
      .poll(async () => (await queue.getJob(executionJobId(id)))?.getState())
      .toBe('completed');
    expect(await queue.getDelayedCount()).toBeGreaterThan(0);

    const done = await waitFor(id, ['SUCCESS', 'FAILED']);
    expect(done.status).toBe('SUCCESS');
    const after = (await nodesOf(id))['after']!;
    expect(after.startedAt!.getTime()).toBeGreaterThanOrEqual(waiting.resumeAt!.getTime() - 50);
  });

  it('cancels a running execution through the cancel message', async () => {
    const id = await createExecution(
      [
        ['start', 'manualTrigger'],
        [
          'slow',
          'httpRequest',
          {
            method: 'GET',
            url: `${baseUrl}/slow`,
            headers: {},
            query: {},
            body: '',
            responseType: 'json',
          },
        ],
        ['log', 'logMessage', { level: 'info', message: 'never' }],
      ],
      [
        ['start', 'slow'],
        ['slow', 'log'],
      ],
    );
    await expect
      .poll(async () => (await nodesOf(id))['slow']?.status, { timeout: 10_000 })
      .toBe('RUNNING');
    const started = Date.now();
    await db.execution.update({ where: { id }, data: { cancelRequestedAt: new Date() } });
    await redis.publish(CANCEL_CHANNEL, id);

    expect((await waitFor(id, ['CANCELLED', 'SUCCESS', 'FAILED'])).status).toBe('CANCELLED');
    expect(Date.now() - started).toBeLessThan(4_000); // did not wait for the 5 s response
    const saved = await nodesOf(id);
    expect(saved['slow']?.status).toBe('CANCELLED');
    expect(saved['log']?.status).toBe('CANCELLED');
  });

  it('marks a failing node and the execution FAILED with the error', async () => {
    const id = await createExecution(
      [
        ['start', 'manualTrigger'],
        ['parse', 'jsonParser', { mode: 'parse', source: '{not json' }],
      ],
      [['start', 'parse']],
    );
    const execution = await waitFor(id, ['SUCCESS', 'FAILED']);
    expect(execution).toMatchObject({ status: 'FAILED', errorCode: 'INVALID_JSON' });
    expect((await nodesOf(id))['parse']).toMatchObject({
      status: 'FAILED',
      error: { code: 'INVALID_JSON' },
    });
  });
});
