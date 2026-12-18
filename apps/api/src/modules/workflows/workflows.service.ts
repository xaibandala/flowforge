import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { PrismaClient, type Prisma } from '@flowforge/database';
import {
  emptyWorkflowGraph,
  ErrorCode,
  type CreateWorkflowRequest,
  type ListWorkflowsQuery,
  type PublishWorkflowRequest,
  type UpdateWorkflowRequest,
  type ValidationIssue,
  type ValidationResult,
  type WorkflowGraph,
} from '@flowforge/shared-types';
import { getNodeDefinition } from '@flowforge/nodes';
import { type NodeTypeRegistry, validateWorkflowGraph } from '@flowforge/workflow-core';
import { AppException } from '../../common/errors/app-exception.js';
import type { RequestContext } from '../../common/http/request-context.js';
import type { WorkspaceMembership } from '../../common/workspaces/workspace-access.guard.js';
import { AuditService } from '../audit/audit.service.js';
import { CredentialsService } from '../credentials/credentials.service.js';
import { ScheduledTriggersService } from '../schedules/scheduled-triggers.service.js';
import { WebhookEndpointsService } from '../webhooks/webhook-endpoints.service.js';

const include = {
  tags: { include: { tag: true } },
  publishedVersion: { select: { id: true, versionNumber: true } },
} as const;

function missing(): AppException {
  return new AppException(ErrorCode.NOT_FOUND, 'Workflow not found.', HttpStatus.NOT_FOUND);
}
function revisionConflict(currentRevision: number): AppException {
  return new AppException(
    ErrorCode.WORKFLOW_REVISION_CONFLICT,
    'The workflow has changed.',
    HttpStatus.CONFLICT,
    { currentRevision },
  );
}
const nodeRegistry: NodeTypeRegistry = { get: getNodeDefinition };

/**
 * Runs the shared validator (execution-engine.md §4). Errors reject the request with
 * 422 WORKFLOW_INVALID and `details.issues`; warnings are returned for `meta.warnings`.
 */
export function checkGraph(
  graph: unknown,
  mode: 'save' | 'publish',
  credentialTypes?: ReadonlyMap<string, string>,
): ValidationIssue[] {
  const result = validateWorkflowGraph(graph, nodeRegistry, { mode, credentialTypes });
  if (!result.valid)
    throw new AppException(
      ErrorCode.WORKFLOW_INVALID,
      mode === 'publish'
        ? 'Fix the problems in this workflow before publishing.'
        : 'Invalid workflow graph.',
      HttpStatus.UNPROCESSABLE_ENTITY,
      { issues: result.issues },
    );
  return result.issues.filter((issue) => issue.severity === 'warning');
}

@Injectable()
export class WorkflowsService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(WebhookEndpointsService) private readonly webhooks: WebhookEndpointsService,
    @Inject(ScheduledTriggersService) private readonly schedules: ScheduledTriggersService,
    @Inject(CredentialsService) private readonly credentials: CredentialsService,
  ) {}

  /** Syncs webhook and schedule rows in the transaction; call `schedules.apply` after it. */
  private async syncTriggers(
    tx: Prisma.TransactionClient,
    workflow: { id: string; workspaceId: string },
    graph: WorkflowGraph | null,
    active: boolean,
  ) {
    await this.webhooks.sync(tx, workflow, graph, active);
    await this.schedules.sync(tx, workflow, graph, active);
  }

  private async find(workspaceId: string, id: string) {
    const workflow = await this.prisma.workflow.findFirst({ where: { id, workspaceId }, include });
    if (!workflow) throw missing();
    return workflow;
  }

  private dto(workflow: Awaited<ReturnType<WorkflowsService['find']>>, full = false) {
    const summary = {
      id: workflow.id,
      name: workflow.name,
      description: workflow.description,
      status: workflow.status,
      hasUnpublishedChanges: workflow.hasUnpublishedChanges,
      publishedVersion: workflow.publishedVersion,
      tags: workflow.tags.map(({ tag }) => ({ id: tag.id, name: tag.name, color: tag.color })),
      triggerTypes: [
        ...new Set(
          ((workflow.draftGraph as WorkflowGraph).nodes ?? [])
            .filter((node) => node.type.endsWith('Trigger'))
            .map((node) => node.type),
        ),
      ],
      lastExecution: null,
      createdAt: workflow.createdAt.toISOString(),
      updatedAt: workflow.updatedAt.toISOString(),
    };
    return full
      ? {
          ...summary,
          draftGraph: workflow.draftGraph,
          draftRevision: workflow.draftRevision,
          createdBy: workflow.createdById,
          updatedBy: workflow.updatedById,
        }
      : summary;
  }

  async list(member: WorkspaceMembership, query: ListWorkflowsQuery) {
    const statuses = query.status
      ? Array.isArray(query.status)
        ? query.status
        : [query.status]
      : null;
    const tagIds = query.tagId ? (Array.isArray(query.tagId) ? query.tagId : [query.tagId]) : [];
    const where: Prisma.WorkflowWhereInput = {
      workspaceId: member.workspaceId,
      status: { in: statuses ?? ['DRAFT', 'ACTIVE', 'INACTIVE'] },
      ...(query.search ? { name: { contains: query.search } } : {}),
      ...(tagIds.length ? { tags: { some: { tagId: { in: tagIds } } } } : {}),
    };
    const [total, workflows] = await this.prisma.$transaction([
      this.prisma.workflow.count({ where }),
      this.prisma.workflow.findMany({
        where,
        include,
        orderBy: { [query.sort]: query.sort === 'name' ? 'asc' : 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      data: workflows.map((workflow) => this.dto(workflow)),
      meta: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  async get(member: WorkspaceMembership, id: string) {
    return this.dto(await this.find(member.workspaceId, id), true);
  }

  private async verifyTags(workspaceId: string, tagIds: string[] = []) {
    if (!tagIds.length) return;
    const count = await this.prisma.tag.count({
      where: { workspaceId, id: { in: [...new Set(tagIds)] } },
    });
    if (count !== new Set(tagIds).size)
      throw new AppException(ErrorCode.NOT_FOUND, 'Tag not found.', HttpStatus.NOT_FOUND);
  }

  private async graphHasChanges(versionId: string | null, graph: WorkflowGraph): Promise<boolean> {
    if (!versionId) return true;
    const version = await this.prisma.workflowVersion.findUniqueOrThrow({
      where: { id: versionId },
      select: { graph: true },
    });
    return !isDeepStrictEqual(version.graph, graph);
  }

  async create(member: WorkspaceMembership, body: CreateWorkflowRequest, context: RequestContext) {
    const graph = body.graph ?? emptyWorkflowGraph;
    const warnings = checkGraph(graph, 'save');
    await this.verifyTags(member.workspaceId, body.tagIds);
    const workflow = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workflow.create({
        data: {
          workspaceId: member.workspaceId,
          name: body.name,
          description: body.description,
          draftGraph: graph as Prisma.InputJsonValue,
          createdById: member.userId,
          updatedById: member.userId,
          tags: { create: (body.tagIds ?? []).map((tagId) => ({ tagId })) },
        },
        include,
      });
      await this.audit.record(
        {
          action: 'workflow.created',
          actorUserId: member.userId,
          workspaceId: member.workspaceId,
          targetType: 'workflow',
          targetId: created.id,
          context,
        },
        tx,
      );
      return created;
    });
    return { data: this.dto(workflow, true), meta: { warnings } };
  }

  async update(
    member: WorkspaceMembership,
    id: string,
    body: UpdateWorkflowRequest,
    context: RequestContext,
  ) {
    const before = await this.find(member.workspaceId, id);
    if (before.status === 'ARCHIVED')
      throw new AppException(
        ErrorCode.WORKFLOW_ARCHIVED,
        'Restore this workflow before editing.',
        HttpStatus.CONFLICT,
      );
    const warnings = body.graph ? checkGraph(body.graph, 'save') : [];
    if (body.tagIds) await this.verifyTags(member.workspaceId, body.tagIds);
    const graphChanged =
      body.graph === undefined
        ? undefined
        : await this.graphHasChanges(before.publishedVersionId, body.graph);
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.workflow.updateMany({
        where: {
          id,
          workspaceId: member.workspaceId,
          draftRevision: body.expectedRevision,
          status: { not: 'ARCHIVED' },
        },
        data: {
          ...(body.name === undefined ? {} : { name: body.name }),
          ...(body.description === undefined ? {} : { description: body.description }),
          ...(body.graph === undefined
            ? {}
            : {
                draftGraph: body.graph as Prisma.InputJsonValue,
                hasUnpublishedChanges: graphChanged,
              }),
          draftRevision: { increment: 1 },
          updatedById: member.userId,
        },
      });
      if (!result.count)
        throw revisionConflict(
          (await tx.workflow.findUnique({ where: { id }, select: { draftRevision: true } }))
            ?.draftRevision ?? before.draftRevision,
        );
      if (body.tagIds) {
        await tx.workflowTag.deleteMany({ where: { workflowId: id } });
        if (body.tagIds.length)
          await tx.workflowTag.createMany({
            data: [...new Set(body.tagIds)].map((tagId) => ({ workflowId: id, tagId })),
          });
      }
      await this.audit.record(
        {
          action: 'workflow.updated',
          actorUserId: member.userId,
          workspaceId: member.workspaceId,
          targetType: 'workflow',
          targetId: id,
          context,
        },
        tx,
      );
      return tx.workflow.findUniqueOrThrow({ where: { id }, include });
    });
    return { data: this.dto(updated, true), meta: { warnings } };
  }

  /** F7: publish-time validation of the current draft, without publishing. */
  async validate(member: WorkspaceMembership, id: string): Promise<ValidationResult> {
    const workflow = await this.find(member.workspaceId, id);
    return validateWorkflowGraph(workflow.draftGraph, nodeRegistry, { mode: 'publish' });
  }

  async remove(member: WorkspaceMembership, id: string, context: RequestContext) {
    const workflow = await this.find(member.workspaceId, id);
    if (workflow.status === 'ACTIVE')
      throw new AppException(
        ErrorCode.WORKFLOW_ACTIVE,
        'Deactivate this workflow before deleting.',
        HttpStatus.CONFLICT,
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.workflow.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'workflow.deleted',
          actorUserId: member.userId,
          workspaceId: member.workspaceId,
          targetType: 'workflow',
          targetId: id,
          metadata: { name: workflow.name },
          context,
        },
        tx,
      );
    });
  }

  async duplicate(member: WorkspaceMembership, id: string, context: RequestContext, name?: string) {
    const source = await this.find(member.workspaceId, id);
    return this.create(
      member,
      {
        name: name ?? `${source.name.slice(0, 143)} (copy)`,
        description: source.description,
        graph: source.draftGraph as WorkflowGraph,
        tagIds: source.tags.map(({ tagId }) => tagId),
      },
      context,
    );
  }

  async publish(
    member: WorkspaceMembership,
    id: string,
    body: PublishWorkflowRequest,
    context: RequestContext,
  ) {
    const before = await this.find(member.workspaceId, id);
    if (before.status === 'ARCHIVED')
      throw new AppException(
        ErrorCode.WORKFLOW_ARCHIVED,
        'Restore this workflow before publishing.',
        HttpStatus.CONFLICT,
      );
    if (before.draftRevision !== body.expectedRevision)
      throw revisionConflict(before.draftRevision);
    if (!before.hasUnpublishedChanges)
      throw new AppException(
        ErrorCode.NO_CHANGES,
        'There are no unpublished changes.',
        HttpStatus.CONFLICT,
      );
    if (
      !(await this.graphHasChanges(before.publishedVersionId, before.draftGraph as WorkflowGraph))
    )
      throw new AppException(
        ErrorCode.NO_CHANGES,
        'The draft matches the published version.',
        HttpStatus.CONFLICT,
      );
    // Bound credentials must exist in this workspace and fit their slots.
    checkGraph(before.draftGraph, 'publish', await this.credentials.typesOf(member.workspaceId));
    const result = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.workflow.updateMany({
        where: {
          id,
          workspaceId: member.workspaceId,
          draftRevision: body.expectedRevision,
          hasUnpublishedChanges: true,
          status: { not: 'ARCHIVED' },
        },
        data: {
          hasUnpublishedChanges: false,
          status: before.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
        },
      });
      if (!claimed.count)
        throw revisionConflict(
          (await tx.workflow.findUnique({ where: { id }, select: { draftRevision: true } }))
            ?.draftRevision ?? before.draftRevision,
        );
      const latest = await tx.workflowVersion.findFirst({
        where: { workflowId: id },
        orderBy: { versionNumber: 'desc' },
      });
      const version = await tx.workflowVersion.create({
        data: {
          workflowId: id,
          versionNumber: (latest?.versionNumber ?? 0) + 1,
          graph: before.draftGraph as Prisma.InputJsonValue,
          graphSchemaVersion: 1,
          changeNote: body.changeNote,
          publishedById: member.userId,
        },
      });
      const workflow = await tx.workflow.update({
        where: { id },
        data: { publishedVersionId: version.id },
        include,
      });
      // Endpoints exist from the first publish, so the URL can be shown before activation.
      await this.syncTriggers(
        tx,
        { id, workspaceId: member.workspaceId },
        before.draftGraph as unknown as WorkflowGraph,
        workflow.status === 'ACTIVE',
      );
      await this.audit.record(
        {
          action: 'workflow.published',
          actorUserId: member.userId,
          workspaceId: member.workspaceId,
          targetType: 'workflow',
          targetId: id,
          metadata: { versionNumber: version.versionNumber },
          context,
        },
        tx,
      );
      return {
        version: {
          id: version.id,
          versionNumber: version.versionNumber,
          createdAt: version.createdAt.toISOString(),
        },
        workflow: this.dto(workflow, true),
      };
    });
    await this.schedules.apply(id);
    return result;
  }

  /** F9: turns webhook and schedule triggers on. Idempotent. */
  async activate(member: WorkspaceMembership, id: string, context: RequestContext) {
    const before = await this.find(member.workspaceId, id);
    if (before.status === 'ARCHIVED')
      throw new AppException(
        ErrorCode.WORKFLOW_ARCHIVED,
        'Restore this workflow before activating it.',
        HttpStatus.CONFLICT,
      );
    if (!before.publishedVersionId)
      throw new AppException(
        ErrorCode.NOT_PUBLISHED,
        'Publish the workflow before activating it.',
        HttpStatus.CONFLICT,
      );
    if (before.status === 'ACTIVE') return this.dto(before, true);
    const version = await this.prisma.workflowVersion.findUniqueOrThrow({
      where: { id: before.publishedVersionId },
      select: { graph: true },
    });
    const workflow = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.workflow.update({
        where: { id },
        data: { status: 'ACTIVE' },
        include,
      });
      await this.syncTriggers(
        tx,
        { id, workspaceId: member.workspaceId },
        version.graph as unknown as WorkflowGraph,
        true,
      );
      await this.audit.record(
        {
          action: 'workflow.activated',
          actorUserId: member.userId,
          workspaceId: member.workspaceId,
          targetType: 'workflow',
          targetId: id,
          context,
        },
        tx,
      );
      return updated;
    });
    await this.schedules.apply(id);
    return this.dto(workflow, true);
  }

  /** F10: turns triggers off; running executions continue. Idempotent. */
  async deactivate(member: WorkspaceMembership, id: string, context: RequestContext) {
    const before = await this.find(member.workspaceId, id);
    if (before.status !== 'ACTIVE') return this.dto(before, true);
    const workflow = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.workflow.update({
        where: { id },
        data: { status: 'INACTIVE' },
        include,
      });
      await this.syncTriggers(tx, { id, workspaceId: member.workspaceId }, null, false);
      await this.audit.record(
        {
          action: 'workflow.deactivated',
          actorUserId: member.userId,
          workspaceId: member.workspaceId,
          targetType: 'workflow',
          targetId: id,
          context,
        },
        tx,
      );
      return updated;
    });
    await this.schedules.apply(id);
    return this.dto(workflow, true);
  }

  async archive(member: WorkspaceMembership, id: string, context: RequestContext) {
    await this.find(member.workspaceId, id);
    const workflow = await this.prisma.$transaction(async (tx) => {
      await this.syncTriggers(tx, { id, workspaceId: member.workspaceId }, null, false);
      return tx.workflow.update({ where: { id }, data: { status: 'ARCHIVED' }, include });
    });
    await this.schedules.apply(id);
    await this.audit.record({
      action: 'workflow.archived',
      actorUserId: member.userId,
      workspaceId: member.workspaceId,
      targetType: 'workflow',
      targetId: id,
      context,
    });
    return this.dto(workflow, true);
  }

  async unarchive(member: WorkspaceMembership, id: string, context: RequestContext) {
    const before = await this.find(member.workspaceId, id);
    if (before.status !== 'ARCHIVED')
      throw new AppException(
        ErrorCode.CONFLICT,
        'Only archived workflows can be restored.',
        HttpStatus.CONFLICT,
      );
    const workflow = await this.prisma.workflow.update({
      where: { id },
      data: { status: before.publishedVersionId ? 'INACTIVE' : 'DRAFT' },
      include,
    });
    await this.audit.record({
      action: 'workflow.restored',
      actorUserId: member.userId,
      workspaceId: member.workspaceId,
      targetType: 'workflow',
      targetId: id,
      context,
    });
    return this.dto(workflow, true);
  }

  async versions(member: WorkspaceMembership, id: string, page: number, pageSize: number) {
    await this.find(member.workspaceId, id);
    const [total, versions] = await this.prisma.$transaction([
      this.prisma.workflowVersion.count({ where: { workflowId: id } }),
      this.prisma.workflowVersion.findMany({
        where: { workflowId: id },
        orderBy: { versionNumber: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const currentId = (await this.find(member.workspaceId, id)).publishedVersionId;
    return {
      data: versions.map((version) => ({
        id: version.id,
        versionNumber: version.versionNumber,
        changeNote: version.changeNote,
        publishedBy: version.publishedById,
        createdAt: version.createdAt.toISOString(),
        isCurrent: version.id === currentId,
      })),
      meta: { page, pageSize, total },
    };
  }

  async version(member: WorkspaceMembership, id: string, versionId: string) {
    await this.find(member.workspaceId, id);
    const version = await this.prisma.workflowVersion.findFirst({
      where: { id: versionId, workflowId: id },
    });
    if (!version)
      throw new AppException(ErrorCode.NOT_FOUND, 'Version not found.', HttpStatus.NOT_FOUND);
    return { ...version, createdAt: version.createdAt.toISOString() };
  }

  async restoreVersion(
    member: WorkspaceMembership,
    id: string,
    versionId: string,
    expectedRevision: number,
    context: RequestContext,
  ) {
    const before = await this.find(member.workspaceId, id);
    if (before.status === 'ARCHIVED')
      throw new AppException(
        ErrorCode.WORKFLOW_ARCHIVED,
        'Restore this workflow first.',
        HttpStatus.CONFLICT,
      );
    const version = await this.prisma.workflowVersion.findFirst({
      where: { id: versionId, workflowId: id },
    });
    if (!version)
      throw new AppException(ErrorCode.NOT_FOUND, 'Version not found.', HttpStatus.NOT_FOUND);
    const graphChanged = await this.graphHasChanges(
      before.publishedVersionId,
      version.graph as WorkflowGraph,
    );
    const workflow = await this.prisma.$transaction(async (tx) => {
      const result = await tx.workflow.updateMany({
        where: { id, workspaceId: member.workspaceId, draftRevision: expectedRevision },
        data: {
          draftGraph: version.graph as Prisma.InputJsonValue,
          draftRevision: { increment: 1 },
          hasUnpublishedChanges: graphChanged,
          updatedById: member.userId,
        },
      });
      if (!result.count)
        throw revisionConflict(
          (await tx.workflow.findUnique({ where: { id }, select: { draftRevision: true } }))
            ?.draftRevision ?? before.draftRevision,
        );
      await this.audit.record(
        {
          action: 'workflow.version_restored',
          actorUserId: member.userId,
          workspaceId: member.workspaceId,
          targetType: 'workflow',
          targetId: id,
          metadata: { versionNumber: version.versionNumber },
          context,
        },
        tx,
      );
      return tx.workflow.findUniqueOrThrow({ where: { id }, include });
    });
    return this.dto(workflow, true);
  }
}
