/**
 * Dummy data for local development and demos: teammates, pending invitations, tags, credentials,
 * published workflows and about 30 days of finished executions, so every page has something to
 * show. Runs once per workspace: it stops when the marker workflow already exists. Executions are
 * written as finished history (no queued or running rows), so the worker never picks them up.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Prisma, PrismaClient } from '@flowforge/database';
import type { WorkflowGraph } from '@flowforge/shared-types';
import { encryptParts, type Keyring } from '@flowforge/server-common';
import { createWorkspaceWithOwner } from '../modules/workspaces/workspace-factory.js';
import { edge, get, node } from './sample-workflows.js';

const MARKER = 'Sync new customers to CRM';
const DAY = 24 * 60 * 60 * 1000;

const TEAMMATES = [
  { name: 'Maria Santos', email: 'maria@flowforge.local', role: 'ADMIN' },
  { name: 'Juan Dela Cruz', email: 'juan@flowforge.local', role: 'EDITOR' },
  { name: 'Ana Reyes', email: 'ana@flowforge.local', role: 'EDITOR' },
  { name: 'Carlo Garcia', email: 'carlo@flowforge.local', role: 'VIEWER' },
] as const;

const INVITES = [
  { email: 'liza@flowforge.local', role: 'EDITOR' },
  { email: 'paolo@flowforge.local', role: 'VIEWER' },
] as const;

const TAGS = [
  { name: 'Finance', color: '#46d369' },
  { name: 'Marketing', color: '#f5c518' },
  { name: 'Operations', color: '#54b9ff' },
  { name: 'Sales', color: '#e50914' },
  { name: 'Support', color: '#b3b3b3' },
];

const CREDENTIALS = [
  { name: 'CRM API token', type: 'httpBearer', data: { token: 'demo-crm-token-not-real' } },
  {
    name: 'Billing service',
    type: 'httpBasic',
    data: { username: 'billing-bot', password: 'demo-password-not-real' },
  },
  {
    name: 'Analytics key',
    type: 'httpHeader',
    data: { headerName: 'X-Api-Key', value: 'demo-key-not-real' },
  },
  {
    name: 'Company mail server',
    type: 'smtp',
    data: {
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      username: 'noreply',
      password: 'demo-password-not-real',
      fromAddress: 'noreply@example.com',
    },
  },
];

type Status = 'ACTIVE' | 'INACTIVE' | 'DRAFT';
interface DemoWorkflow {
  name: string;
  description: string;
  status: Status;
  tags: string[];
  /** Share of runs that fail, 0 to 1. */
  failRate: number;
  /** Runs per day, on average. */
  runsPerDay: number;
  mode: 'MANUAL' | 'SCHEDULE' | 'WEBHOOK';
  graph: WorkflowGraph;
}

/** A straight trigger → fetch → shape → log flow; enough for the editor and run history. */
function linear(trigger: string, fetchUrl: string, shape: string, log: string): WorkflowGraph {
  return {
    schemaVersion: 1,
    nodes: [
      node('start', 'manualTrigger', trigger, 0, 0, {}),
      node('fetch', 'httpRequest', 'Fetch data', 0, 140, get(fetchUrl)),
      node('shape', 'transformData', shape, 0, 280, {
        keepInput: false,
        mappings: [{ outputPath: 'count', expression: '{{ $input.body.length }}' }],
      }),
      node('log', 'logMessage', log, 0, 420, {
        level: 'info',
        message: 'Processed {{ $input.count }} records',
      }),
    ],
    edges: [edge('start', 'fetch'), edge('fetch', 'shape'), edge('shape', 'log')],
  } as WorkflowGraph;
}

function branching(trigger: string, fetchUrl: string, question: string): WorkflowGraph {
  return {
    schemaVersion: 1,
    nodes: [
      node('start', 'manualTrigger', trigger, 0, 0, {}),
      node('fetch', 'httpRequest', 'Fetch data', 0, 140, get(fetchUrl)),
      node('check', 'ifElse', question, 0, 280, {
        mode: 'all',
        conditions: [{ left: '{{ $input.status }}', operator: 'equals', right: '200' }],
      }),
      node('ok', 'logMessage', 'Log success', -160, 420, { level: 'info', message: 'All good' }),
      node('alert', 'logMessage', 'Log alert', 160, 420, {
        level: 'warn',
        message: 'Needs attention',
      }),
    ],
    edges: [
      edge('start', 'fetch'),
      edge('fetch', 'check'),
      edge('check', 'ok', 'true'),
      edge('check', 'alert', 'false'),
    ],
  } as WorkflowGraph;
}

const API = 'https://jsonplaceholder.typicode.com';
const WORKFLOWS: DemoWorkflow[] = [
  {
    name: MARKER,
    description: 'Copies customers created today into the CRM.',
    status: 'ACTIVE',
    tags: ['Sales'],
    failRate: 0.08,
    runsPerDay: 2.5,
    mode: 'SCHEDULE',
    graph: linear('Every morning', `${API}/users`, 'Map to CRM fields', 'Log sync'),
  },
  {
    name: 'Daily sales report',
    description: 'Totals yesterday’s orders and emails the summary to the sales team.',
    status: 'ACTIVE',
    tags: ['Sales', 'Finance'],
    failRate: 0.04,
    runsPerDay: 1,
    mode: 'SCHEDULE',
    graph: linear('Every day at 7:00', `${API}/posts`, 'Total orders', 'Log report'),
  },
  {
    name: 'Invoice payment reminders',
    description: 'Finds unpaid invoices older than 14 days and sends a reminder.',
    status: 'ACTIVE',
    tags: ['Finance'],
    failRate: 0.22,
    runsPerDay: 1.5,
    mode: 'SCHEDULE',
    graph: branching('Every weekday', `${API}/todos`, 'Any overdue?'),
  },
  {
    name: 'New support ticket triage',
    description: 'Labels incoming tickets and alerts on-call for urgent ones.',
    status: 'ACTIVE',
    tags: ['Support'],
    failRate: 0.1,
    runsPerDay: 4,
    mode: 'WEBHOOK',
    graph: branching('Ticket received', `${API}/comments`, 'Urgent?'),
  },
  {
    name: 'Newsletter sign-up welcome',
    description: 'Sends a welcome email when someone joins the newsletter.',
    status: 'ACTIVE',
    tags: ['Marketing'],
    failRate: 0.03,
    runsPerDay: 3,
    mode: 'WEBHOOK',
    graph: linear('Sign-up received', `${API}/users/1`, 'Build email', 'Log welcome'),
  },
  {
    name: 'Inventory low-stock alert',
    description: 'Checks stock levels every hour and warns when an item runs low.',
    status: 'ACTIVE',
    tags: ['Operations'],
    failRate: 0.15,
    runsPerDay: 2,
    mode: 'SCHEDULE',
    graph: branching('Every hour', `${API}/albums`, 'Below threshold?'),
  },
  {
    name: 'Weekly backup check',
    description: 'Confirms last night’s backups finished and logs their size.',
    status: 'INACTIVE',
    tags: ['Operations'],
    failRate: 0.3,
    runsPerDay: 0.4,
    mode: 'MANUAL',
    graph: branching('Run check', `${API}/photos/1`, 'Backup found?'),
  },
  {
    name: 'Lead scoring',
    description: 'Scores new leads from the website form. Still being designed.',
    status: 'DRAFT',
    tags: ['Sales', 'Marketing'],
    failRate: 0,
    runsPerDay: 0,
    mode: 'MANUAL',
    graph: linear('Lead received', `${API}/users`, 'Score lead', 'Log score'),
  },
  {
    name: 'Refund approval flow',
    description: 'Routes refund requests above 5,000 to a manager.',
    status: 'DRAFT',
    tags: ['Finance', 'Support'],
    failRate: 0,
    runsPerDay: 0,
    mode: 'MANUAL',
    graph: branching('Refund requested', `${API}/posts/1`, 'Above limit?'),
  },
];

const ERRORS = [
  { code: 'HTTP_ERROR', message: 'The server answered 503 Service Unavailable.' },
  { code: 'TIMEOUT', message: 'The request took longer than 30 seconds.' },
  { code: 'EXPRESSION_ERROR', message: 'Cannot read "email" of undefined.' },
  { code: 'HTTP_ERROR', message: 'The server answered 401 Unauthorized.' },
];

/** Small seeded random generator, so every run creates the same history. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export async function seedDemoData(
  prisma: PrismaClient,
  input: { workspaceId: string; ownerId: string; passwordHash: string; keys: Keyring },
): Promise<boolean> {
  const { workspaceId, ownerId, passwordHash, keys } = input;
  if (await prisma.workflow.findFirst({ where: { workspaceId, name: MARKER } })) return false;
  const rand = random(2026);
  const now = Date.now();

  // Teammates: each gets a personal workspace (like a real sign-up) and joins this one.
  const members: string[] = [ownerId];
  for (const mate of TEAMMATES) {
    let user = await prisma.user.findUnique({ where: { email: mate.email } });
    if (!user) {
      user = await prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: { email: mate.email, name: mate.name, passwordHash, emailVerifiedAt: new Date() },
        });
        await createWorkspaceWithOwner(tx, {
          name: `${mate.name.split(' ')[0]}'s workspace`,
          ownerId: created.id,
          isPersonal: true,
        });
        return created;
      });
    }
    await prisma.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
      update: {},
      create: { workspaceId, userId: user.id, role: mate.role },
    });
    if (mate.role !== 'VIEWER') members.push(user.id);
  }

  for (const invite of INVITES) {
    await prisma.workspaceInvitation.create({
      data: {
        workspaceId,
        email: invite.email,
        role: invite.role,
        tokenHash: hash(randomBytes(32).toString('hex')),
        invitedById: ownerId,
        expiresAt: new Date(now + 7 * DAY),
      },
    });
  }

  const tagIds = new Map<string, string>();
  for (const tag of TAGS) {
    const existing = await prisma.tag.findFirst({ where: { workspaceId, name: tag.name } });
    const row = existing ?? (await prisma.tag.create({ data: { workspaceId, ...tag } }));
    tagIds.set(tag.name, row.id);
  }

  for (const credential of CREDENTIALS) {
    if (await prisma.credential.findFirst({ where: { workspaceId, name: credential.name } }))
      continue;
    await prisma.credential.create({
      data: {
        workspaceId,
        name: credential.name,
        type: credential.type,
        createdById: ownerId,
        lastUsedAt: new Date(now - Math.floor(rand() * 5) * DAY),
        ...encryptParts(JSON.stringify(credential.data), keys),
      },
    });
  }

  let executions = 0;
  for (const demo of WORKFLOWS) {
    const author = members[Math.floor(rand() * members.length)] ?? ownerId;
    const workflow = await prisma.workflow.create({
      data: {
        workspaceId,
        name: demo.name,
        description: demo.description,
        status: demo.status,
        draftGraph: demo.graph as unknown as Prisma.InputJsonValue,
        hasUnpublishedChanges: demo.status === 'DRAFT',
        createdById: author,
        updatedById: author,
        createdAt: new Date(now - 40 * DAY),
        tags: { create: demo.tags.map((name) => ({ tagId: tagIds.get(name) ?? '' })) },
      },
    });
    if (demo.status === 'DRAFT') continue;

    const version = await prisma.workflowVersion.create({
      data: {
        workflowId: workflow.id,
        versionNumber: 1,
        graph: demo.graph as unknown as Prisma.InputJsonValue,
        graphSchemaVersion: 1,
        changeNote: 'First version',
        publishedById: author,
        createdAt: new Date(now - 35 * DAY),
      },
    });
    await prisma.workflow.update({
      where: { id: workflow.id },
      data: { publishedVersionId: version.id },
    });

    // Runs spread over the last 30 days, newest first in the list because of createdAt.
    for (let day = 30; day >= 0; day--) {
      const runs = Math.round(demo.runsPerDay * (0.5 + rand()));
      for (let run = 0; run < runs; run++) {
        const startedAt = new Date(now - day * DAY - Math.floor(rand() * DAY * 0.9));
        if (startedAt.getTime() > now - 60_000) continue;
        const roll = rand();
        const status =
          roll < demo.failRate ? 'FAILED' : roll < demo.failRate + 0.02 ? 'CANCELLED' : 'SUCCESS';
        await createExecution(prisma, {
          workspaceId,
          workflowId: workflow.id,
          versionId: version.id,
          graph: demo.graph,
          mode: rand() < 0.15 ? 'MANUAL' : demo.mode,
          status,
          startedAt,
          triggeredById: demo.mode === 'MANUAL' ? author : null,
          error: ERRORS[Math.floor(rand() * ERRORS.length)] ?? ERRORS[0]!,
          rand,
        });
        executions++;
      }
    }
  }
  console.log(
    `Added ${TEAMMATES.length} teammates, ${INVITES.length} invitations, ${TAGS.length} tags, ` +
      `${CREDENTIALS.length} credentials, ${WORKFLOWS.length} workflows and ${executions} runs.`,
  );
  return true;
}

async function createExecution(
  prisma: PrismaClient,
  run: {
    workspaceId: string;
    workflowId: string;
    versionId: string;
    graph: WorkflowGraph;
    mode: 'MANUAL' | 'SCHEDULE' | 'WEBHOOK';
    status: 'SUCCESS' | 'FAILED' | 'CANCELLED';
    startedAt: Date;
    triggeredById: string | null;
    error: { code: string; message: string };
    rand: () => number;
  },
) {
  // Follow the graph in order; a branching flow takes its "true" path.
  const order = run.graph.nodes.filter((n) => n.id !== 'alert');
  const failAt = run.status === 'FAILED' ? 1 + Math.floor(run.rand() * (order.length - 1)) : -1;
  const stopAt = run.status === 'CANCELLED' ? 2 : order.length;

  let clock = run.startedAt.getTime() + 40;
  const nodes: Prisma.NodeExecutionCreateWithoutExecutionInput[] = [];
  const logs: Prisma.ExecutionLogCreateWithoutExecutionInput[] = [];
  for (const [index, step] of order.entries()) {
    if (index >= stopAt || (failAt >= 0 && index > failAt)) {
      nodes.push({ nodeId: step.id, nodeType: step.type, status: 'SKIPPED' });
      continue;
    }
    const took =
      step.type === 'httpRequest'
        ? 150 + Math.floor(run.rand() * 900)
        : 2 + Math.floor(run.rand() * 25);
    const started = new Date(clock);
    clock += took;
    const failed = index === failAt;
    nodes.push({
      nodeId: step.id,
      nodeType: step.type,
      status: failed ? 'FAILED' : 'SUCCESS',
      attempt: 1,
      output: failed ? undefined : (sampleOutput(step.type) as Prisma.InputJsonValue),
      outputBranch: step.type === 'ifElse' ? 'true' : null,
      error: failed ? run.error : undefined,
      startedAt: started,
      finishedAt: new Date(clock),
      durationMs: took,
      createdAt: started,
    });
    logs.push({
      nodeId: step.id,
      level: failed ? 'ERROR' : 'INFO',
      message: failed ? `${step.name} failed: ${run.error.message}` : `${step.name} finished`,
      createdAt: new Date(clock),
    });
  }
  if (run.status === 'CANCELLED')
    logs.push({ level: 'WARN', message: 'Run cancelled by a user', createdAt: new Date(clock) });

  const durationMs = clock - run.startedAt.getTime();
  await prisma.execution.create({
    data: {
      workspaceId: run.workspaceId,
      workflowId: run.workflowId,
      workflowVersionId: run.versionId,
      mode: run.mode,
      status: run.status,
      triggerNodeId: run.graph.nodes[0]?.id ?? 'start',
      triggerData: { source: run.mode.toLowerCase() },
      triggeredById: run.triggeredById,
      activeMs: durationMs,
      errorCode: run.status === 'FAILED' ? run.error.code : null,
      errorMessage: run.status === 'FAILED' ? run.error.message : null,
      queuedAt: new Date(run.startedAt.getTime() - 30),
      startedAt: run.startedAt,
      finishedAt: new Date(clock),
      durationMs,
      createdAt: run.startedAt,
      nodes: { create: nodes },
      logs: { create: logs },
    },
  });
}

function sampleOutput(type: string): unknown {
  switch (type) {
    case 'httpRequest':
      return { status: 200, headers: { 'content-type': 'application/json' }, body: [{ id: 1 }] };
    case 'transformData':
      return { count: 1 };
    case 'ifElse':
      return { status: 200 };
    case 'logMessage':
      return { logged: true };
    default:
      return {};
  }
}
