import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaClient } from '@flowforge/database';
import {
  ErrorCode,
  hasPermission,
  type Permission,
  type WorkspaceRole,
} from '@flowforge/shared-types';
import { type AuthenticatedRequest } from '../auth/auth-user.js';
import { AppException } from '../errors/app-exception.js';

/** The caller's membership in the workspace named by the `:workspaceId` route parameter. */
export interface WorkspaceMembership {
  memberId: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}

type MemberRequest = AuthenticatedRequest & { membership?: WorkspaceMembership };

const REQUIRED_PERMISSION = 'flowforge:requiredPermission';

/** Requires the caller's role in `:workspaceId` to grant `permission`. */
export const RequirePermission = (permission: Permission): MethodDecorator =>
  SetMetadata(REQUIRED_PERMISSION, permission);

/** Injects the caller's membership. Only valid on routes with a `:workspaceId` parameter. */
export const CurrentMembership = createParamDecorator(
  (_data: unknown, context: ExecutionContext): WorkspaceMembership => {
    const membership = context.switchToHttp().getRequest<MemberRequest>().membership;
    if (!membership) throw new Error('CurrentMembership used on a route without :workspaceId');
    return membership;
  },
);

const ID_PATTERN = /^[0-9a-f-]{36}$/i;

/**
 * Global guard for workspace routes (risk R8). Callers who are not members get 404, so
 * workspace IDs are never confirmed to outsiders. Members without the permission get 403.
 */
@Injectable()
export class WorkspaceAccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<MemberRequest>();
    const permission = this.reflector.get<Permission | undefined>(
      REQUIRED_PERMISSION,
      context.getHandler(),
    );
    const workspaceId = request.params?.['workspaceId'];

    if (workspaceId === undefined) {
      if (permission) throw new Error('@RequirePermission used on a route without :workspaceId');
      return true;
    }
    if (!request.user) return true; // Public route; nothing to check.

    if (typeof workspaceId !== 'string' || !ID_PATTERN.test(workspaceId)) throw notFound();
    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: request.user.id } },
      select: { id: true, role: true },
    });
    if (!member) throw notFound();

    if (permission && !hasPermission(member.role, permission)) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Your role in this workspace does not allow this action.',
        HttpStatus.FORBIDDEN,
      );
    }

    request.membership = {
      memberId: member.id,
      workspaceId,
      userId: request.user.id,
      role: member.role,
    };
    return true;
  }
}

function notFound(): AppException {
  return new AppException(ErrorCode.NOT_FOUND, 'Workspace not found.', HttpStatus.NOT_FOUND);
}
