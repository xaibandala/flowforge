import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PrismaClient } from '@flowforge/database';
import {
  type AcceptInvitationResponse,
  type AssignableRole,
  canAssignRole,
  type CreateInvitationRequest,
  ErrorCode,
  type Invitation,
  type InvitationPreview,
  type OffsetPage,
  type OffsetPaginationQuery,
} from '@flowforge/shared-types';
import { AppException } from '../../common/errors/app-exception.js';
import type { RequestContext } from '../../common/http/request-context.js';
import type { WorkspaceMembership } from '../../common/workspaces/workspace-access.guard.js';
import { AuditService } from '../audit/audit.service.js';
import { createOpaqueToken, hashOpaqueToken } from '../auth/opaque-token.js';
import { invitationEmail } from '../mail/mail-templates.js';
import { MailService } from '../mail/mail.service.js';
import { toInvitationDto, toWorkspaceDto } from './workspace.mapper.js';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class InvitationsService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** M4: pending invitations only. */
  async listPending(
    membership: WorkspaceMembership,
    query: OffsetPaginationQuery,
  ): Promise<OffsetPage<Invitation>> {
    const where = {
      workspaceId: membership.workspaceId,
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    };
    const [total, invitations] = await this.prisma.$transaction([
      this.prisma.workspaceInvitation.count({ where }),
      this.prisma.workspaceInvitation.findMany({
        where,
        include: { invitedBy: true },
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      data: invitations.map(toInvitationDto),
      meta: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  /** M5 */
  async create(
    membership: WorkspaceMembership,
    input: CreateInvitationRequest,
    context: RequestContext,
  ): Promise<Invitation> {
    if (!canAssignRole(membership.role, input.role)) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Your role cannot invite members with this role.',
        HttpStatus.FORBIDDEN,
      );
    }
    const existingMember = await this.prisma.workspaceMember.findFirst({
      where: { workspaceId: membership.workspaceId, user: { email: input.email } },
      select: { id: true },
    });
    if (existingMember) {
      throw new AppException(
        ErrorCode.ALREADY_MEMBER,
        'This person is already a member of the workspace.',
        HttpStatus.CONFLICT,
      );
    }
    const pending = await this.prisma.workspaceInvitation.findFirst({
      where: {
        workspaceId: membership.workspaceId,
        email: input.email,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (pending) {
      throw new AppException(
        ErrorCode.INVITATION_PENDING,
        'This person already has a pending invitation.',
        HttpStatus.CONFLICT,
      );
    }

    const { token, hash } = createOpaqueToken();
    const invitation = await this.prisma.workspaceInvitation.create({
      data: {
        workspaceId: membership.workspaceId,
        email: input.email,
        role: input.role,
        tokenHash: hash,
        invitedById: membership.userId,
        expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
      },
      include: { invitedBy: true, workspace: true },
    });

    await this.mail.send(
      invitationEmail(
        input.email,
        invitation.invitedBy?.name ?? 'A FlowForge user',
        invitation.workspace.name,
        input.role,
        this.mail.appUrl(`/invitations/${token}`),
      ),
    );
    await this.audit.record({
      action: 'member.invited',
      actorUserId: membership.userId,
      workspaceId: membership.workspaceId,
      targetType: 'invitation',
      targetId: invitation.id,
      metadata: { email: input.email, role: input.role },
      context,
    });
    return toInvitationDto(invitation);
  }

  /** M6 */
  async revoke(
    membership: WorkspaceMembership,
    invitationId: string,
    context: RequestContext,
  ): Promise<void> {
    const revoked = await this.prisma.workspaceInvitation.updateMany({
      where: {
        id: invitationId,
        workspaceId: membership.workspaceId,
        acceptedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    if (revoked.count === 0) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Invitation not found.', HttpStatus.NOT_FOUND);
    }
    await this.audit.record({
      action: 'member.invitation_revoked',
      actorUserId: membership.userId,
      workspaceId: membership.workspaceId,
      targetType: 'invitation',
      targetId: invitationId,
      context,
    });
  }

  /** M7: public preview for the accept page. */
  async preview(token: string): Promise<InvitationPreview> {
    const invitation = await this.findUsable(token);
    return {
      workspaceName: invitation.workspace.name,
      invitedByName: invitation.invitedBy?.name ?? null,
      email: invitation.email,
      role: invitation.role as AssignableRole,
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  /** M8 */
  async accept(
    token: string,
    userId: string,
    context: RequestContext,
  ): Promise<AcceptInvitationResponse> {
    const invitation = await this.findUsable(token);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.email !== invitation.email) {
      throw new AppException(
        ErrorCode.INVITATION_EMAIL_MISMATCH,
        'This invitation was sent to a different email address.',
        HttpStatus.FORBIDDEN,
      );
    }
    const existing = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: invitation.workspaceId, userId } },
      select: { id: true },
    });
    if (existing) {
      throw new AppException(
        ErrorCode.ALREADY_MEMBER,
        'You are already a member of this workspace.',
        HttpStatus.CONFLICT,
      );
    }

    const member = await this.prisma.$transaction(async (tx) => {
      // Conditional update: an invitation can be accepted only once.
      const claimed = await tx.workspaceInvitation.updateMany({
        where: {
          id: invitation.id,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count === 0) throw invitationNotFound();
      const created = await tx.workspaceMember.create({
        data: { workspaceId: invitation.workspaceId, userId, role: invitation.role },
      });
      await this.audit.record(
        {
          action: 'member.joined',
          actorUserId: userId,
          workspaceId: invitation.workspaceId,
          targetType: 'member',
          targetId: created.id,
          metadata: { invitationId: invitation.id, role: invitation.role },
          context,
        },
        tx,
      );
      return created;
    });

    return { workspace: toWorkspaceDto(invitation.workspace, member.role), role: member.role };
  }

  /** Finds an invitation that can still be accepted; anything else is 404. */
  private async findUsable(token: string) {
    const invitation = await this.prisma.workspaceInvitation.findUnique({
      where: { tokenHash: hashOpaqueToken(token) },
      include: { workspace: true, invitedBy: true },
    });
    if (
      !invitation ||
      invitation.acceptedAt ||
      invitation.revokedAt ||
      invitation.expiresAt <= new Date()
    ) {
      throw invitationNotFound();
    }
    return invitation;
  }
}

function invitationNotFound(): AppException {
  return new AppException(
    ErrorCode.NOT_FOUND,
    'This invitation is invalid, already used, or expired.',
    HttpStatus.NOT_FOUND,
  );
}
