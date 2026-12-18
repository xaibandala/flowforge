import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PrismaClient, type Prisma } from '@flowforge/database';
import {
  type AssignableRole,
  canAssignRole,
  canManageMember,
  ErrorCode,
  hasPermission,
  type ListMembersQuery,
  type Member,
  type OffsetPage,
  type OffsetPaginationQuery,
} from '@flowforge/shared-types';
import { AppException } from '../../common/errors/app-exception.js';
import type { RequestContext } from '../../common/http/request-context.js';
import type { WorkspaceMembership } from '../../common/workspaces/workspace-access.guard.js';
import { AuditService } from '../audit/audit.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { toMemberDto } from './workspace.mapper.js';

@Injectable()
export class MembersService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RealtimeGateway) private readonly realtime: RealtimeGateway,
  ) {}

  /** M1 */
  async list(
    membership: WorkspaceMembership,
    query: ListMembersQuery & OffsetPaginationQuery,
  ): Promise<OffsetPage<Member>> {
    const where: Prisma.WorkspaceMemberWhereInput = {
      workspaceId: membership.workspaceId,
      ...(query.role ? { role: query.role } : {}),
      ...(query.search
        ? {
            user: {
              OR: [{ name: { contains: query.search } }, { email: { contains: query.search } }],
            },
          }
        : {}),
    };
    const [total, members] = await this.prisma.$transaction([
      this.prisma.workspaceMember.count({ where }),
      this.prisma.workspaceMember.findMany({
        where,
        include: { user: true },
        orderBy: { createdAt: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      data: members.map(toMemberDto),
      meta: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  /** M2 */
  async changeRole(
    membership: WorkspaceMembership,
    memberId: string,
    role: AssignableRole,
    context: RequestContext,
  ): Promise<Member> {
    const target = await this.findMember(membership.workspaceId, memberId);
    if (target.role === 'OWNER') {
      throw new AppException(
        ErrorCode.CANNOT_CHANGE_OWNER_ROLE,
        "The owner's role cannot be changed. Transfer ownership instead.",
        HttpStatus.CONFLICT,
      );
    }
    if (!canManageMember(membership.role, target.role) || !canAssignRole(membership.role, role)) {
      throw forbidden('Your role cannot make this change.');
    }

    const updated = await this.prisma.workspaceMember.update({
      where: { id: target.id },
      data: { role },
      include: { user: true },
    });
    await this.audit.record({
      action: 'member.role_changed',
      actorUserId: membership.userId,
      workspaceId: membership.workspaceId,
      targetType: 'member',
      targetId: target.id,
      metadata: { userId: target.userId, before: target.role, after: role },
      context,
    });
    return toMemberDto(updated);
  }

  /** M3: removes a member, or lets the caller leave. */
  async remove(
    membership: WorkspaceMembership,
    memberId: string,
    context: RequestContext,
  ): Promise<void> {
    const target = await this.findMember(membership.workspaceId, memberId);
    const leaving = target.id === membership.memberId;

    if (leaving && target.role === 'OWNER') {
      throw new AppException(
        ErrorCode.OWNER_CANNOT_LEAVE,
        'Transfer ownership before leaving this workspace.',
        HttpStatus.CONFLICT,
      );
    }
    if (
      !leaving &&
      (!hasPermission(membership.role, 'members.manage') ||
        !canManageMember(membership.role, target.role))
    ) {
      throw forbidden('Your role cannot remove this member.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.workspaceMember.delete({ where: { id: target.id } });
      await this.audit.record(
        {
          action: leaving ? 'member.left' : 'member.removed',
          actorUserId: membership.userId,
          workspaceId: membership.workspaceId,
          targetType: 'member',
          targetId: target.id,
          metadata: { userId: target.userId, role: target.role },
          context,
        },
        tx,
      );
    });
    await this.realtime.removeFromWorkspace(target.userId, membership.workspaceId);
  }

  private async findMember(workspaceId: string, memberId: string) {
    const member = await this.prisma.workspaceMember.findFirst({
      where: { id: memberId, workspaceId },
    });
    if (!member) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Member not found.', HttpStatus.NOT_FOUND);
    }
    return member;
  }
}

function forbidden(message: string): AppException {
  return new AppException(ErrorCode.FORBIDDEN, message, HttpStatus.FORBIDDEN);
}
