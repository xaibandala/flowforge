import { Prisma, type PrismaClient } from '@flowforge/database';
import { SecretRedactor } from '../credentials/redactor.js';
import type { ExecutionMode } from '@flowforge/node-sdk';
import { type WorkflowGraph } from '@flowforge/shared-types';
import type {
  ExecutionRecord,
  ExecutionStatus,
  ExecutionStore,
  ExecutionUpdate,
  NodeFailure,
  NodeState,
  NodeStatus,
} from '@flowforge/workflow-core';

/** Largest node output stored (R9); bigger outputs keep a preview and set `outputTruncated`. */
export const MAX_OUTPUT_BYTES = 1024 * 1024;
const PREVIEW_CHARS = 2048;

function json(
  value: unknown,
): Prisma.InputJsonValue | typeof Prisma.DbNull | typeof Prisma.JsonNull {
  if (value === undefined) return Prisma.DbNull;
  if (value === null) return Prisma.JsonNull;
  return value as Prisma.InputJsonValue;
}

function failure(value: unknown): NodeFailure | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { code, message } = value as Record<string, unknown>;
  return { code: String(code ?? 'UNKNOWN'), message: String(message ?? '') };
}

/** Stores a node output, or a preview of it when it is over the limit. */
export function storedOutput(output: unknown): { output: unknown; truncated: boolean } {
  if (output === undefined) return { output: undefined, truncated: false };
  const text = JSON.stringify(output) ?? 'null';
  if (Buffer.byteLength(text) <= MAX_OUTPUT_BYTES) return { output, truncated: false };
  return { output: { truncated: true, preview: text.slice(0, PREVIEW_CHARS) }, truncated: true };
}

/**
 * MySQL implementation of the engine's store (ADR-0002). Every status change that two workers
 * could race on is a conditional UPDATE, so only one of them wins.
 */
export class PrismaExecutionStore implements ExecutionStore {
  /** Node types of executions this worker has claimed, for creating node rows. */
  private readonly nodeTypes = new Map<string, Map<string, string>>();

  constructor(
    private readonly prisma: PrismaClient,
    /** Removes credential values from everything stored (R7). */
    private readonly redactor: SecretRedactor = new SecretRedactor(),
  ) {}

  async claimExecution(
    executionId: string,
    from: readonly ExecutionStatus[],
  ): Promise<ExecutionRecord | null> {
    const claimed = await this.prisma.execution.updateMany({
      // A cancel request does not block the claim: the engine sees it and cancels cleanly.
      where: { id: executionId, status: { in: [...from] } },
      data: { status: 'RUNNING', resumeAt: null },
    });
    if (claimed.count === 0) return null;
    const row = await this.prisma.execution.findUniqueOrThrow({
      where: { id: executionId },
      include: {
        workflow: { select: { name: true } },
        workflowVersion: { select: { graph: true } },
      },
    });
    const graph = (row.workflowVersion?.graph ??
      row.draftGraphSnapshot) as unknown as WorkflowGraph;
    this.nodeTypes.set(executionId, new Map(graph.nodes.map((node) => [node.id, node.type])));
    return {
      id: row.id,
      workflowId: row.workflowId,
      workflowName: row.workflow.name,
      mode: row.mode as ExecutionMode,
      status: 'RUNNING',
      graph,
      triggerNodeId: row.triggerNodeId,
      triggerData: row.triggerData ?? undefined,
      startedAt: row.startedAt ?? undefined,
      finishedAt: row.finishedAt ?? undefined,
      activeMs: row.activeMs,
      error: row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? '' } : undefined,
    };
  }

  async initNodes(executionId: string, nodeIds: readonly string[]): Promise<void> {
    const types = this.nodeTypes.get(executionId);
    await this.prisma.nodeExecution.createMany({
      data: nodeIds.map((nodeId) => ({
        executionId,
        nodeId,
        nodeType: types?.get(nodeId) ?? 'unknown',
      })),
      skipDuplicates: true,
    });
  }

  async loadNodeStates(executionId: string): Promise<Map<string, NodeState>> {
    const rows = await this.prisma.nodeExecution.findMany({ where: { executionId } });
    return new Map(
      rows.map((row) => [
        row.nodeId,
        {
          nodeId: row.nodeId,
          status: row.status,
          attempt: row.attempt,
          output: row.output ?? undefined,
          branches: (row.branches as string[] | null) ?? undefined,
          variables: (row.variables as Record<string, unknown> | null) ?? undefined,
          error: failure(row.error),
          resumeState: row.resumeState ?? undefined,
          startedAt: row.startedAt ?? undefined,
          finishedAt: row.finishedAt ?? undefined,
          copiedFrom: row.copiedFromId ?? undefined,
        },
      ]),
    );
  }

  async claimNode(
    executionId: string,
    nodeId: string,
    from: readonly NodeStatus[],
  ): Promise<boolean> {
    const claimed = await this.prisma.nodeExecution.updateMany({
      where: { executionId, nodeId, status: { in: [...from] } },
      data: { status: 'RUNNING' },
    });
    return claimed.count === 1;
  }

  async saveNode(executionId: string, unsafe: NodeState): Promise<void> {
    const state = this.redactor.redact(executionId, unsafe);
    const { output, truncated } = storedOutput(state.output);
    const { startedAt, finishedAt } = state;
    await this.prisma.nodeExecution.update({
      where: { executionId_nodeId: { executionId, nodeId: state.nodeId } },
      data: {
        status: state.status,
        attempt: state.attempt,
        output: json(output),
        outputTruncated: truncated,
        outputBranch: state.branches?.[0] ?? null,
        branches: json(state.branches),
        variables: json(state.variables),
        resumeState: json(state.resumeState),
        error: json(state.error),
        startedAt: startedAt ?? null,
        finishedAt: finishedAt ?? null,
        durationMs: startedAt && finishedAt ? finishedAt.getTime() - startedAt.getTime() : null,
      },
    });
  }

  async updateExecution(executionId: string, unsafe: ExecutionUpdate): Promise<void> {
    const update = { ...unsafe, error: this.redactor.redact(executionId, unsafe.error) };
    const { finishedAt } = update;
    // The engine sends startedAt only when the run starts; the final update needs it for the duration.
    const startedAt =
      update.startedAt ??
      (finishedAt
        ? ((
            await this.prisma.execution.findUnique({
              where: { id: executionId },
              select: { startedAt: true },
            })
          )?.startedAt ?? undefined)
        : undefined);
    await this.prisma.execution.update({
      where: { id: executionId },
      data: {
        status: update.status,
        activeMs: Math.round(update.activeMs),
        ...(startedAt ? { startedAt } : {}),
        finishedAt: finishedAt ?? null,
        resumeAt: update.resumeAt ?? null,
        errorCode: update.error?.code.slice(0, 64) ?? null,
        errorMessage: update.error?.message.slice(0, 1000) ?? null,
        durationMs: startedAt && finishedAt ? finishedAt.getTime() - startedAt.getTime() : null,
      },
    });
    if (finishedAt || update.status === 'WAITING') this.nodeTypes.delete(executionId);
  }

  async isCancelRequested(executionId: string): Promise<boolean> {
    const row = await this.prisma.execution.findUnique({
      where: { id: executionId },
      select: { cancelRequestedAt: true },
    });
    return Boolean(row?.cancelRequestedAt);
  }

  async nextSeq(executionId: string): Promise<number> {
    const row = await this.prisma.execution.update({
      where: { id: executionId },
      data: { eventSeq: { increment: 1 } },
      select: { eventSeq: true },
    });
    return row.eventSeq;
  }
}
