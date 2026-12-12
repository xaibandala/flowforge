import type {
  User as UserRecord,
  Workspace as WorkspaceRecord,
  WorkspaceInvitation as InvitationRecord,
  WorkspaceMember as MemberRecord,
  WorkspaceRole,
} from '@flowforge/database';
import type {
  AssignableRole,
  Invitation,
  Member,
  Workspace,
  WorkspaceSummary,
} from '@flowforge/shared-types';

export function toWorkspaceDto(workspace: WorkspaceRecord, role: WorkspaceRole): Workspace {
  return {
    id: workspace.id,
    name: workspace.name,
    slug: workspace.slug,
    isPersonal: workspace.isPersonal,
    role,
    createdAt: workspace.createdAt.toISOString(),
  };
}

export function toWorkspaceSummaryDto(membership: {
  role: WorkspaceRole;
  workspace: WorkspaceRecord & { _count: { members: number } };
}): WorkspaceSummary {
  return {
    ...toWorkspaceDto(membership.workspace, membership.role),
    memberCount: membership.workspace._count.members,
  };
}

export function toMemberDto(member: MemberRecord & { user: UserRecord }): Member {
  return {
    id: member.id,
    user: { id: member.user.id, name: member.user.name, email: member.user.email },
    role: member.role,
    createdAt: member.createdAt.toISOString(),
  };
}

export function toInvitationDto(
  invitation: InvitationRecord & { invitedBy: UserRecord | null },
): Invitation {
  return {
    id: invitation.id,
    email: invitation.email,
    role: invitation.role as AssignableRole,
    invitedBy: invitation.invitedBy
      ? { id: invitation.invitedBy.id, name: invitation.invitedBy.name }
      : null,
    expiresAt: invitation.expiresAt.toISOString(),
    createdAt: invitation.createdAt.toISOString(),
  };
}
