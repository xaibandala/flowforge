import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { executionQuotaReached, type Prisma, PrismaClient } from '@flowforge/database';
import { getNodeDefinition } from '@flowforge/nodes';
import {
  CANCEL_CHANNEL,
  type Env,
  EXECUTION_PRIORITY,
  type ExecutionJob,
  executionJobId,
} from '@flowforge/server-common';
import {
  type CursorPage,
  ErrorCode,
  type ExecuteWorkflowRequest,
  type ExecutionDetails,
  type ExecutionLogItem,
  type ExecutionSummary,
  FINISHED_EXECUTION_STATUSES,
  type ListExecutionLogsQuery,
  type ListExecutionsQuery,
  type NodeExecutionDetails,
  type NodeFailureDto,
  type WorkflowGraph,
} from '@flowforge/shared-types';
import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { AppException } from '../../common/errors/app-exception.js';
import type { WorkspaceMembership } from '../../common/workspaces/workspace-access.guard.js';
import { ENV } from '../../infrastructure/infrastructure.module.js';
import { checkGraph } from '../workflows/workflows.service.js';
import { EXECUTIONS_QUEUE } from './queue.provider.js';

const PREVIEW_CHARS = 2048;
const LOG_LEVELS = ['DEBUG', 'INFO', 'WARN', 'ERROR'] as const;

const summaryInclude = {
  workflow: { select: { id: true, name: true } },
  workflowVersion: { select: { versionNumber: true } },
  triggeredBy: { select: { id: true, name: true } },
} as const;
type ExecutionRow = Prisma.ExecutionGetPayload<{ include: typeof summaryInclude }>;

const iso = (date: Date | null) => date?.toISOString() ?? null;

function notFound(): AppException {
  return new AppException(ErrorCode.NOT_FOUND, 'Execution not found.', HttpStatus.NOT_FOUND);
}
function invalidTrigger(message: string): AppException {
  return new AppException(ErrorCode.INVALID_TRIGGER_NODE, message, HttpStatus.BAD_REQUEST);
}
function failure(value: unknown): NodeFailureDto | null {
  if (!value || typeof value !== 'object') return null;
  const { code, message } = value as Record<string, unknown>;
  return { code: String(code ?? 'UNKNOWN'), message: String(message ?? '') };
}

function encodeCursor(parts: (string | number)[]): string {
  return Buffer.from(JSON.stringify(parts)).toString('base64url');
}
function decodeCursor(cursor: string | undefined): unknown[] | null {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as unknown;
    if (Array.isArray(value)) return value;
  } catch {
    // fall through
  }
  throw new AppException(ErrorCode.VALIDATION_ERROR, 'Invalid cursor.', HttpStatus.BAD_REQUEST);
}

/** Starts, lists, cancels and retries executions (api spec §3.5 F13, §3.10 E1–E6). */
@Injectable()
export class ExecutionsService {
  private readonly logger = new Logger('Executions');

  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(Redis) private readonly redis: Redis,
    @Inject(EXECUTIONS_QUEUE) private readonly queue: Queue<ExecutionJob>,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** DEMO_MODE (R19): refuses a new execution once the workspace used its daily quota. */
  async assertQuota(workspaceId: string): Promise<void> {
    if (!this.env.DEMO_MODE) return;
    if (await executionQuotaReached(this.prisma, workspaceId, this.env.DEMO_EXECUTIONS_PER_DAY))
      throw new AppException(
        ErrorCode.EXECUTION_QUOTA_EXCEEDED,
        `The demo allows ${this.env.DEMO_EXECUTIONS_PER_DAY} executions per workspace in 24 hours.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
  }

  /** F13: creates a QUEUED execution, then adds its job. */
  async execute(member: WorkspaceMembership, workflowId: string, body: ExecuteWorkflowRequest) {
    const workflow = await this.prisma.workflow.findFirst({
      where: { id: workflowId, workspaceId: member.workspaceId },
      include: { publishedVersion: { select: { id: true, graph: true } } },
    });
    if (!workflow)
      throw new AppException(ErrorCode.NOT_FOUND, 'Workflow not found.', HttpStatus.NOT_FOUND);
    if (workflow.status === 'ARCHIVED')
      throw new AppException(
        ErrorCode.WORKFLOW_ARCHIVED,
        'Archived workflows cannot run.',
        HttpStatus.CONFLICT,
      );

    let graph: WorkflowGraph;
    if (body.mode === 'MANUAL') {
      if (!workflow.publishedVersion)
        throw new AppException(
          ErrorCode.NOT_PUBLISHED,
          'Publish the workflow first, or start a test run of the draft.',
          HttpStatus.CONFLICT,
        );
      graph = workflow.publishedVersion.graph as unknown as WorkflowGraph;
    } else {
      if (body.expectedRevision !== workflow.draftRevision)
        throw new AppException(
          ErrorCode.WORKFLOW_REVISION_CONFLICT,
          'The workflow has changed.',
          HttpStatus.CONFLICT,
          { currentRevision: workflow.draftRevision },
        );
      checkGraph(workflow.draftGraph, 'publish');
      graph = workflow.draftGraph as unknown as WorkflowGraph;
    }
    const triggerNodeId = this.triggerFor(graph, body.mode, body.triggerNodeId);
    await this.assertQuota(member.workspaceId);

    const execution = await this.prisma.execution.create({
      data: {
        workspaceId: member.workspaceId,
        workflowId,
        workflowVersionId: body.mode === 'MANUAL' ? workflow.publishedVersion!.id : null,
        draftGraphSnapshot:
          body.mode === 'TEST' ? (graph as unknown as Prisma.InputJsonValue) : undefined,
        mode: body.mode,
        status: 'QUEUED',
        triggerNodeId,
        triggerData: body.input as Prisma.InputJsonValue | undefined,
        triggeredById: member.userId,
        priority: EXECUTION_PRIORITY[body.mode],
        queuedAt: new Date(),
      },
    });
    await this.enqueue(execution.id, execution.priority);
    return { data: { executionId: execution.id, status: 'QUEUED' as const } };
  }

  /** Default: the only Manual Trigger. TEST runs may start from any trigger. */
  private triggerFor(graph: WorkflowGraph, mode: 'MANUAL' | 'TEST', requested?: string): string {
    const isTrigger = (type: string) => getNodeDefinition(type)?.category === 'trigger';
    if (requested) {
      const node = graph.nodes.find((item) => item.id === requested);
      if (!node || !isTrigger(node.type))
        throw invalidTrigger('The start node must be a trigger in this workflow.');
      if (mode === 'MANUAL' && node.type !== 'manualTrigger')
        throw invalidTrigger('Manual runs start from a Manual Trigger.');
      return node.id;
    }
    const manual = graph.nodes.filter((node) => node.type === 'manualTrigger');
    if (manual.length !== 1)
      throw invalidTrigger(
        manual.length
          ? 'This workflow has several Manual Triggers; choose one.'
          : 'This workflow has no Manual Trigger.',
      );
    return manual[0]!.id;
  }

  /** If the add fails, the row stays QUEUED and reconciliation queues it later (§4.1). */
  async enqueue(executionId: string, priority: number): Promise<void> {
    try {
      await this.queue.add(
        'run',
        { executionId },
        { jobId: executionJobId(executionId), priority },
      );
    } catch (error) {
      this.logger.warn(
        { executionId, error: (error as Error).message },
        'Could not queue the execution; reconciliation will retry',
      );
    }
  }

  private async find(workspaceId: string, id: string) {
    const execution = await this.prisma.execution.findFirst({
      where: { id, workspaceId },
      include: summaryInclude,
    });
    if (!execution) throw notFound();
    return execution;
  }

  private summary(row: ExecutionRow): ExecutionSummary {
    return {
      id: row.id,
      workflow: row.workflow,
      versionNumber: row.workflowVersion?.versionNumber ?? null,
      mode: row.mode,
      status: row.status,
      triggerNodeId: row.triggerNodeId,
      triggeredBy: row.triggeredBy,
      retryOfId: row.retryOfId,
      errorCode: row.errorCode,
      errorMessage: row.errorMessage,
      queuedAt: iso(row.queuedAt),
      startedAt: iso(row.startedAt),
      finishedAt: iso(row.finishedAt),
      durationMs: row.durationMs,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** E1: newest first, keyset-paginated on (createdAt, id). */
  async list(member: WorkspaceMembership, query: ListExecutionsQuery) {
    const cursor = decodeCursor(query.cursor);
    const where: Prisma.ExecutionWhereInput = {
      workspaceId: member.workspaceId,
      ...(query.workflowId ? { workflowId: query.workflowId } : {}),
      ...(query.status?.length ? { status: { in: query.status } } : {}),
      ...(query.mode?.length ? { mode: { in: query.mode } } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };
    if (cursor) {
      const [createdAt, id] = cursor as [string, string];
      where.AND = {
        OR: [
          { createdAt: { lt: new Date(createdAt) } },
          { createdAt: new Date(createdAt), id: { lt: id } },
        ],
      };
    }
    const rows = await this.prisma.execution.findMany({
      where,
      include: summaryInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    const hasMore = rows.length > query.limit;
    return {
      data: page.map((row) => this.summary(row)),
      meta: {
        hasMore,
        nextCursor: hasMore && last ? encodeCursor([last.createdAt.toISOString(), last.id]) : null,
      },
    } satisfies CursorPage<ExecutionSummary>;
  }

  private async graphOf(row: { workflowVersionId: string | null; draftGraphSnapshot: unknown }) {
    if (!row.workflowVersionId) return row.draftGraphSnapshot as WorkflowGraph;
    const version = await this.prisma.workflowVersion.findUniqueOrThrow({
      where: { id: row.workflowVersionId },
      select: { graph: true },
    });
    return version.graph as unknown as WorkflowGraph;
  }

  /** E2: summary, the graph that ran, and every node's status. */
  async get(member: WorkspaceMembership, id: string): Promise<{ data: ExecutionDetails }> {
    const row = await this.find(member.workspaceId, id);
    const graph = await this.graphOf(row);
    const position = new Map(graph.nodes.map((node, index) => [node.id, index]));
    const nodes = (await this.prisma.nodeExecution.findMany({ where: { executionId: id } })).sort(
      (a, b) => (position.get(a.nodeId) ?? 0) - (position.get(b.nodeId) ?? 0),
    );
    return {
      data: {
        ...this.summary(row),
        graph,
        triggerData: row.triggerData,
        eventSeq: row.eventSeq,
        resumeAt: iso(row.resumeAt),
        cancelRequestedAt: iso(row.cancelRequestedAt),
        nodes: nodes.map((node) => ({
          nodeId: node.nodeId,
          nodeType: node.nodeType,
          status: node.status,
          attempt: node.attempt,
          outputBranch: node.outputBranch,
          outputPreview:
            node.output === null ? null : JSON.stringify(node.output).slice(0, PREVIEW_CHARS),
          outputTruncated: node.outputTruncated,
          error: failure(node.error),
          startedAt: iso(node.startedAt),
          finishedAt: iso(node.finishedAt),
          durationMs: node.durationMs,
        })),
      },
    };
  }

  /** E3: full node result; `input` is rebuilt from upstream outputs (schema doc §8.2). */
  async node(
    member: WorkspaceMembership,
    id: string,
    nodeId: string,
  ): Promise<{ data: NodeExecutionDetails }> {
    const row = await this.find(member.workspaceId, id);
    const nodes = await this.prisma.nodeExecution.findMany({ where: { executionId: id } });
    const node = nodes.find((item) => item.nodeId === nodeId);
    if (!node) throw notFound();
    const graph = await this.graphOf(row);
    const byId = new Map(nodes.map((item) => [item.nodeId, item]));
    const active = graph.edges.filter((edge) => {
      const source = byId.get(edge.source);
      return (
        edge.target === nodeId &&
        ((source?.branches as string[] | null) ?? []).includes(edge.sourceHandle)
      );
    });
    const graphNode = graph.nodes.find((item) => item.id === nodeId);
    const multiInput = (getNodeDefinition(graphNode?.type ?? '')?.inputs.length ?? 1) > 1;
    let input: unknown = null;
    if (nodeId === row.triggerNodeId) input = row.triggerData;
    else if (multiInput)
      input = Object.fromEntries(
        active.map((edge) => [edge.targetHandle, byId.get(edge.source)?.output ?? null]),
      );
    else if (active[0]) input = byId.get(active[0].source)?.output ?? null;

    return {
      data: {
        nodeId: node.nodeId,
        nodeType: node.nodeType,
        status: node.status,
        attempt: node.attempt,
        input,
        output: node.output,
        outputBranch: node.outputBranch,
        outputTruncated: node.outputTruncated,
        branches: (node.branches as string[] | null) ?? [],
        error: failure(node.error),
        copiedFromId: node.copiedFromId,
        startedAt: iso(node.startedAt),
        finishedAt: iso(node.finishedAt),
        durationMs: node.durationMs,
      },
    };
  }

  /** E4: oldest first; `level` is a minimum. */
  async logs(member: WorkspaceMembership, id: string, query: ListExecutionLogsQuery) {
    await this.find(member.workspaceId, id);
    const cursor = decodeCursor(query.cursor);
    const minimum = query.level ? LOG_LEVELS.indexOf(query.level) : 0;
    const rows = await this.prisma.executionLog.findMany({
      where: {
        executionId: id,
        ...(query.nodeId ? { nodeId: query.nodeId } : {}),
        ...(minimum ? { level: { in: [...LOG_LEVELS.slice(minimum)] } } : {}),
        ...(cursor ? { id: { gt: BigInt(String(cursor[0])) } } : {}),
      },
      orderBy: { id: 'asc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const hasMore = rows.length > query.limit;
    return {
      data: page.map((log) => ({
        id: log.id.toString(),
        nodeId: log.nodeId,
        level: log.level,
        message: log.message,
        data: log.data,
        createdAt: log.createdAt.toISOString(),
      })),
      meta: {
        hasMore,
        nextCursor: hasMore ? encodeCursor([page.at(-1)!.id.toString()]) : null,
      },
    } satisfies CursorPage<ExecutionLogItem>;
  }

  /**
   * E5: QUEUED and WAITING executions are cancelled here; a RUNNING one is stopped by the
   * worker holding it (pub/sub message, and the flag it checks between nodes).
   */
  async cancel(member: WorkspaceMembership, id: string) {
    const row = await this.find(member.workspaceId, id);
    if (row.status === 'CANCELLED') return { data: { status: row.status } };
    if (FINISHED_EXECUTION_STATUSES.includes(row.status))
      throw new AppException(
        ErrorCode.EXECUTION_FINISHED,
        'This execution has already finished.',
        HttpStatus.CONFLICT,
      );
    const now = new Date();
    const cancelledHere = await this.prisma.$transaction(async (tx) => {
      await tx.execution.updateMany({
        where: { id, cancelRequestedAt: null },
        data: { cancelRequestedAt: now },
      });
      const { count } = await tx.execution.updateMany({
        where: { id, status: { in: ['PENDING', 'QUEUED', 'WAITING'] } },
        data: { status: 'CANCELLED', finishedAt: now, resumeAt: null },
      });
      if (count)
        await tx.nodeExecution.updateMany({
          where: { executionId: id, status: { in: ['PENDING', 'WAITING', 'RUNNING'] } },
          data: { status: 'CANCELLED', finishedAt: now },
        });
      return count === 1;
    });
    if (cancelledHere) {
      await this.queue.remove(executionJobId(id)).catch(() => undefined);
      return { data: { status: 'CANCELLED' as const } };
    }
    await this.redis.publish(CANCEL_CHANNEL, id);
    const current = await this.prisma.execution.findUniqueOrThrow({
      where: { id },
      select: { status: true },
    });
    return { data: { status: current.status } };
  }

  /** E6: new RETRY execution of the same graph; successful nodes are copied (engine §5.9). */
  async retry(member: WorkspaceMembership, id: string) {
    const original = await this.find(member.workspaceId, id);
    if (original.status !== 'FAILED' && original.status !== 'CANCELLED')
      throw new AppException(
        ErrorCode.EXECUTION_NOT_RETRYABLE,
        'Only failed or cancelled executions can be retried.',
        HttpStatus.CONFLICT,
      );
    const workflow = await this.prisma.workflow.findUniqueOrThrow({
      where: { id: original.workflowId },
      select: { status: true },
    });
    if (workflow.status === 'ARCHIVED')
      throw new AppException(
        ErrorCode.WORKFLOW_ARCHIVED,
        'Archived workflows cannot run.',
        HttpStatus.CONFLICT,
      );

    await this.assertQuota(member.workspaceId);
    const execution = await this.prisma.$transaction(async (tx) => {
      const created = await tx.execution.create({
        data: {
          workspaceId: original.workspaceId,
          workflowId: original.workflowId,
          workflowVersionId: original.workflowVersionId,
          draftGraphSnapshot: (original.draftGraphSnapshot ?? undefined) as
            Prisma.InputJsonValue | undefined,
          mode: 'RETRY',
          status: 'QUEUED',
          triggerNodeId: original.triggerNodeId,
          triggerData: (original.triggerData ?? undefined) as Prisma.InputJsonValue | undefined,
          triggeredById: member.userId,
          retryOfId: original.id,
          priority: EXECUTION_PRIORITY.RETRY,
          queuedAt: new Date(),
        },
      });
      const succeeded = await tx.nodeExecution.findMany({
        where: { executionId: original.id, status: 'SUCCESS' },
      });
      if (succeeded.length)
        await tx.nodeExecution.createMany({
          data: succeeded.map((node) => ({
            executionId: created.id,
            nodeId: node.nodeId,
            nodeType: node.nodeType,
            status: 'SUCCESS' as const,
            attempt: node.attempt,
            output: (node.output ?? undefined) as Prisma.InputJsonValue | undefined,
            outputTruncated: node.outputTruncated,
            outputBranch: node.outputBranch,
            branches: (node.branches ?? undefined) as Prisma.InputJsonValue | undefined,
            variables: (node.variables ?? undefined) as Prisma.InputJsonValue | undefined,
            startedAt: node.startedAt,
            finishedAt: node.finishedAt,
            durationMs: node.durationMs,
            copiedFromId: node.id,
          })),
        });
      return created;
    });
    await this.enqueue(execution.id, execution.priority);
    return { data: { executionId: execution.id } };
  }
}
