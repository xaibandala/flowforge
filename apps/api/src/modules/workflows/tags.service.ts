import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PrismaClient } from '@flowforge/database';
import { ErrorCode } from '@flowforge/shared-types';
import { AppException } from '../../common/errors/app-exception.js';
import type { RequestContext } from '../../common/http/request-context.js';
import type { WorkspaceMembership } from '../../common/workspaces/workspace-access.guard.js';
import { AuditService } from '../audit/audit.service.js';

@Injectable()
export class TagsService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(member: WorkspaceMembership) {
    return this.prisma.tag.findMany({
      where: { workspaceId: member.workspaceId },
      orderBy: { name: 'asc' },
    });
  }

  async create(
    member: WorkspaceMembership,
    body: { name: string; color: string },
    context: RequestContext,
  ) {
    const exists = await this.prisma.tag.findUnique({
      where: { workspaceId_name: { workspaceId: member.workspaceId, name: body.name } },
    });
    if (exists)
      throw new AppException(
        ErrorCode.TAG_EXISTS,
        'A tag with this name already exists.',
        HttpStatus.CONFLICT,
      );
    let tag;
    try {
      tag = await this.prisma.tag.create({ data: { workspaceId: member.workspaceId, ...body } });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002')
        throw new AppException(
          ErrorCode.TAG_EXISTS,
          'A tag with this name already exists.',
          HttpStatus.CONFLICT,
        );
      throw error;
    }
    await this.audit.record({
      action: 'tag.created',
      actorUserId: member.userId,
      workspaceId: member.workspaceId,
      targetType: 'tag',
      targetId: tag.id,
      context,
    });
    return tag;
  }

  async update(
    member: WorkspaceMembership,
    id: string,
    body: { name?: string; color?: string },
    context: RequestContext,
  ) {
    const existing = await this.prisma.tag.findFirst({
      where: { id, workspaceId: member.workspaceId },
    });
    if (!existing)
      throw new AppException(ErrorCode.NOT_FOUND, 'Tag not found.', HttpStatus.NOT_FOUND);
    if (body.name && body.name !== existing.name) {
      const duplicate = await this.prisma.tag.findUnique({
        where: { workspaceId_name: { workspaceId: member.workspaceId, name: body.name } },
      });
      if (duplicate)
        throw new AppException(
          ErrorCode.TAG_EXISTS,
          'A tag with this name already exists.',
          HttpStatus.CONFLICT,
        );
    }
    let tag;
    try {
      tag = await this.prisma.tag.update({ where: { id }, data: body });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002')
        throw new AppException(
          ErrorCode.TAG_EXISTS,
          'A tag with this name already exists.',
          HttpStatus.CONFLICT,
        );
      throw error;
    }
    await this.audit.record({
      action: 'tag.updated',
      actorUserId: member.userId,
      workspaceId: member.workspaceId,
      targetType: 'tag',
      targetId: id,
      context,
    });
    return tag;
  }

  async remove(member: WorkspaceMembership, id: string, context: RequestContext) {
    const result = await this.prisma.tag.deleteMany({
      where: { id, workspaceId: member.workspaceId },
    });
    if (!result.count)
      throw new AppException(ErrorCode.NOT_FOUND, 'Tag not found.', HttpStatus.NOT_FOUND);
    await this.audit.record({
      action: 'tag.deleted',
      actorUserId: member.userId,
      workspaceId: member.workspaceId,
      targetType: 'tag',
      targetId: id,
      context,
    });
  }
}
