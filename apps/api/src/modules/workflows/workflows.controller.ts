import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  createTagSchema,
  createWorkflowSchema,
  duplicateWorkflowSchema,
  listWorkflowsQuerySchema,
  offsetPaginationQuerySchema,
  publishWorkflowSchema,
  restoreVersionSchema,
  updateTagSchema,
  updateWorkflowSchema,
  type CreateWorkflowRequest,
  type ListWorkflowsQuery,
  type PublishWorkflowRequest,
  type UpdateWorkflowRequest,
} from '@flowforge/shared-types';
import { Ctx, type RequestContext } from '../../common/http/request-context.js';
import {
  CurrentMembership,
  RequirePermission,
  type WorkspaceMembership,
} from '../../common/workspaces/workspace-access.guard.js';
import { ApiZodBody } from '../../common/validation/api-zod-body.decorator.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { TagsService } from './tags.service.js';
import { WorkflowsService } from './workflows.service.js';

@ApiTags('workflows')
@ApiBearerAuth()
@Controller('workspaces/:workspaceId/workflows')
export class WorkflowsController {
  constructor(@Inject(WorkflowsService) private readonly workflows: WorkflowsService) {}

  @Get()
  @RequirePermission('workflows.read')
  list(
    @CurrentMembership() member: WorkspaceMembership,
    @Query(new ZodValidationPipe(listWorkflowsQuerySchema)) query: ListWorkflowsQuery,
  ) {
    return this.workflows.list(member, query);
  }

  @Post()
  @RequirePermission('workflows.write')
  @ApiZodBody(createWorkflowSchema)
  create(
    @CurrentMembership() member: WorkspaceMembership,
    @Body(new ZodValidationPipe(createWorkflowSchema)) body: CreateWorkflowRequest,
    @Ctx() context: RequestContext,
  ) {
    return this.workflows.create(member, body, context);
  }

  @Get(':workflowId')
  @RequirePermission('workflows.read')
  async get(@CurrentMembership() member: WorkspaceMembership, @Param('workflowId') id: string) {
    return { data: await this.workflows.get(member, id) };
  }

  @Patch(':workflowId')
  @RequirePermission('workflows.write')
  @ApiZodBody(updateWorkflowSchema)
  async update(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
    @Body(new ZodValidationPipe(updateWorkflowSchema)) body: UpdateWorkflowRequest,
    @Ctx() context: RequestContext,
  ) {
    return this.workflows.update(member, id, body, context);
  }

  @Post(':workflowId/validate')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('workflows.read')
  async validate(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
  ) {
    return { data: await this.workflows.validate(member, id) };
  }

  @Delete(':workflowId')
  @RequirePermission('workflows.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
    @Ctx() context: RequestContext,
  ) {
    return this.workflows.remove(member, id, context);
  }

  @Post(':workflowId/duplicate')
  @RequirePermission('workflows.write')
  @ApiZodBody(duplicateWorkflowSchema)
  duplicate(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
    @Body(new ZodValidationPipe(duplicateWorkflowSchema)) body: { name?: string },
    @Ctx() context: RequestContext,
  ) {
    return this.workflows.duplicate(member, id, context, body.name);
  }

  @Post(':workflowId/publish')
  @RequirePermission('workflows.publish')
  @ApiZodBody(publishWorkflowSchema)
  async publish(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
    @Body(new ZodValidationPipe(publishWorkflowSchema)) body: PublishWorkflowRequest,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.workflows.publish(member, id, body, context) };
  }

  /** F9 */
  @Post(':workflowId/activate')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('workflows.publish')
  async activate(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.workflows.activate(member, id, context) };
  }

  /** F10 */
  @Post(':workflowId/deactivate')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('workflows.publish')
  async deactivate(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.workflows.deactivate(member, id, context) };
  }

  @Post(':workflowId/archive')
  @RequirePermission('workflows.publish')
  @HttpCode(HttpStatus.OK)
  async archive(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.workflows.archive(member, id, context) };
  }

  @Post(':workflowId/restore')
  @RequirePermission('workflows.publish')
  @HttpCode(HttpStatus.OK)
  async restore(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.workflows.unarchive(member, id, context) };
  }

  @Get(':workflowId/versions')
  @RequirePermission('workflows.read')
  versions(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
    @Query(new ZodValidationPipe(offsetPaginationQuerySchema))
    query: { page: number; pageSize: number },
  ) {
    return this.workflows.versions(member, id, query.page, query.pageSize);
  }

  @Get(':workflowId/versions/:versionId')
  @RequirePermission('workflows.read')
  async version(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
    @Param('versionId') versionId: string,
  ) {
    return { data: await this.workflows.version(member, id, versionId) };
  }

  @Post(':workflowId/versions/:versionId/restore')
  @RequirePermission('workflows.write')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(restoreVersionSchema)
  async restoreVersion(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') id: string,
    @Param('versionId') versionId: string,
    @Body(new ZodValidationPipe(restoreVersionSchema)) body: { expectedRevision: number },
    @Ctx() context: RequestContext,
  ) {
    return {
      data: await this.workflows.restoreVersion(
        member,
        id,
        versionId,
        body.expectedRevision,
        context,
      ),
    };
  }
}

@ApiTags('tags')
@ApiBearerAuth()
@Controller('workspaces/:workspaceId/tags')
export class TagsController {
  constructor(@Inject(TagsService) private readonly tags: TagsService) {}

  @Get()
  @RequirePermission('workflows.read')
  async list(@CurrentMembership() member: WorkspaceMembership) {
    return { data: await this.tags.list(member) };
  }

  @Post()
  @RequirePermission('workflows.write')
  @ApiZodBody(createTagSchema)
  async create(
    @CurrentMembership() member: WorkspaceMembership,
    @Body(new ZodValidationPipe(createTagSchema)) body: { name: string; color: string },
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.tags.create(member, body, context) };
  }

  @Patch(':tagId')
  @RequirePermission('workflows.write')
  @ApiZodBody(updateTagSchema)
  async update(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('tagId') id: string,
    @Body(new ZodValidationPipe(updateTagSchema)) body: { name?: string; color?: string },
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.tags.update(member, id, body, context) };
  }

  @Delete(':tagId')
  @RequirePermission('workflows.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('tagId') id: string,
    @Ctx() context: RequestContext,
  ) {
    return this.tags.remove(member, id, context);
  }
}
