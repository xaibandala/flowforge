import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PrismaClient } from '@flowforge/database';
import {
  ErrorCode,
  type Member,
  type Workspace,
  type WorkspaceSummary,
} from '@flowforge/shared-types';
import { AppException } from '../../common/errors/app-exception.js';
import type { RequestContext } from '../../common/http/request-context.js';
import type { WorkspaceMembership } from '../../common/workspaces/workspace-access.guard.js';
import { AuditService } from '../audit/audit.service.js';
import { createWorkspaceWithOwner } from './workspace-factory.js';
import { toMemberDto, toWorkspaceDto, toWorkspaceSummaryDto } from './workspace.mapper.js';

/** A user may own at most this many workspaces (api-specification.md W2). */
export const MAX_OWNED_WORKSPACES = 10;

@Injectable()
export class WorkspacesService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** W1 */
  async listForUser(userId: string): Promise<WorkspaceSummary[]> {
    const memberships = await this.prisma.workspaceMember.findMany({
      where: { userId },
      include: { workspace: { include: { _count: { select: { members: true } } } } },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map(toWorkspaceSummaryDto);
  }

  /** W2 */
  async create(userId: string, name: string, context: RequestContext): Promise<Workspace> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.emailVerifiedAt) {
      throw new AppException(
        ErrorCode.EMAIL_NOT_VERIFIED,
        'Verify your email address before creating workspaces.',
        HttpStatus.FORBIDDEN,
      );
    }

    const workspace = await this.prisma.$transaction(async (tx) => {
      const owned = await tx.workspaceMember.count({ where: { userId, role: 'OWNER' } });
      if (owned >= MAX_OWNED_WORKSPACES) {
        throw new AppException(
          ErrorCode.WORKSPACE_LIMIT_REACHED,
          `You can own at most ${MAX_OWNED_WORKSPACES} workspaces.`,
          HttpStatus.CONFLICT,
        );
      }
      const created = await createWorkspaceWithOwner(tx, {
        name,
        ownerId: userId,
        isPersonal: false,
      });
      await this.audit.record(
        {
          action: 'workspace.created',
          actorUserId: userId,
          workspaceId: created.id,
          targetType: 'workspace',
          targetId: created.id,
          context,
        },
        tx,
      );
      return created;
    });
    return toWorkspaceDto(workspace, 'OWNER');
  }

  /** W3 */
  async get(membership: WorkspaceMembership): Promise<Workspace> {
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: membership.workspaceId },
    });
    return toWorkspaceDto(workspace, membership.role);
  }

  /** W4 */
  async update(
    membership: WorkspaceMembership,
    changes: { name?: string },
    context: RequestContext,
  ): Promise<Workspace> {
    const before = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: membership.workspaceId },
    });
    const workspace = await this.prisma.workspace.update({
      where: { id: membership.workspaceId },
      data: { ...(changes.name === undefined ? {} : { name: changes.name }) },
    });
    await this.audit.record({
      action: 'workspace.updated',
      actorUserId: membership.userId,
      workspaceId: workspace.id,
      targetType: 'workspace',
      targetId: workspace.id,
      metadata: { before: { name: before.name }, after: { name: workspace.name } },
      context,
    });
    return toWorkspaceDto(workspace, membership.role);
  }

  /** W5: deletes the workspace and everything in it. */
  async delete(
    membership: WorkspaceMembership,
    confirmName: string,
    context: RequestContext,
  ): Promise<void> {
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: membership.workspaceId },
    });
    if (workspace.isPersonal) {
      throw new AppException(
        ErrorCode.CANNOT_DELETE_PERSONAL_WORKSPACE,
        'Your personal workspace cannot be deleted.',
        HttpStatus.CONFLICT,
      );
    }
    if (confirmName !== workspace.name) {
      throw new AppException(
        ErrorCode.CONFIRMATION_MISMATCH,
        'Type the workspace name exactly to confirm.',
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.workspace.delete({ where: { id: workspace.id } });
      // Recorded without workspaceId: the workspace's own audit rows are deleted with it.
      await this.audit.record(
        {
          action: 'workspace.deleted',
          actorUserId: membership.userId,
          targetType: 'workspace',
          targetId: workspace.id,
          metadata: { name: workspace.name },
          context,
        },
        tx,
      );
    });
  }

  /** W6: makes another member Owner; the current Owner becomes Admin. */
  async transferOwnership(
    membership: WorkspaceMembership,
    memberId: string,
    context: RequestContext,
  ): Promise<Member[]> {
    if (membership.role !== 'OWNER') {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Only the owner can transfer ownership.',
        HttpStatus.FORBIDDEN,
      );
    }
    const target = await this.prisma.workspaceMember.findFirst({
      where: { id: memberId, workspaceId: membership.workspaceId },
    });
    if (!target || target.id === membership.memberId) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Member not found.', HttpStatus.NOT_FOUND);
    }

    await this.prisma.$transaction(async (tx) => {
      // Claim the current ownership before promoting the target. A concurrent
      // transfer cannot leave two Owners even if both requests passed the guard.
      const demoted = await tx.workspaceMember.updateMany({
        where: { id: membership.memberId, workspaceId: membership.workspaceId, role: 'OWNER' },
        data: { role: 'ADMIN' },
      });
      if (demoted.count !== 1) {
        throw new AppException(
          ErrorCode.FORBIDDEN,
          'Only the current owner can transfer ownership.',
          HttpStatus.FORBIDDEN,
        );
      }
      await tx.workspaceMember.update({ where: { id: target.id }, data: { role: 'OWNER' } });
      await this.audit.record(
        {
          action: 'member.ownership_transferred',
          actorUserId: membership.userId,
          workspaceId: membership.workspaceId,
          targetType: 'member',
          targetId: target.id,
          metadata: { toUserId: target.userId },
          context,
        },
        tx,
      );
    });

    const members = await this.prisma.workspaceMember.findMany({
      where: { workspaceId: membership.workspaceId },
      include: { user: true },
      orderBy: { createdAt: 'asc' },
    });
    return members.map(toMemberDto);
  }
}
