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
  type CreateWorkspaceRequest,
  createWorkspaceRequestSchema,
  type UpdateWorkspaceRequest,
  updateWorkspaceRequestSchema,
  type DeleteWorkspaceRequest,
  deleteWorkspaceRequestSchema,
  type TransferOwnershipRequest,
  transferOwnershipRequestSchema,
  type UpdateMemberRequest,
  updateMemberRequestSchema,
  type CreateInvitationRequest,
  createInvitationRequestSchema,
  type ListMembersQuery,
  listMembersQuerySchema,
  type OffsetPaginationQuery,
  offsetPaginationQuerySchema,
  opaqueTokenSchema,
} from '@flowforge/shared-types';
import { CurrentUser, Public, type AuthUser } from '../../common/auth/auth-user.js';
import { Ctx, type RequestContext } from '../../common/http/request-context.js';
import {
  CurrentMembership,
  RequirePermission,
  type WorkspaceMembership,
} from '../../common/workspaces/workspace-access.guard.js';
import { ApiZodBody } from '../../common/validation/api-zod-body.decorator.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { WorkspacesService } from './workspaces.service.js';
import { MembersService } from './members.service.js';
import { InvitationsService } from './invitations.service.js';

@ApiTags('workspaces')
@ApiBearerAuth()
@Controller('workspaces')
export class WorkspacesController {
  constructor(
    @Inject(WorkspacesService) private readonly workspaces: WorkspacesService,
    @Inject(MembersService) private readonly members: MembersService,
    @Inject(InvitationsService) private readonly invitations: InvitationsService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return { data: await this.workspaces.listForUser(user.id) };
  }

  @Post()
  @ApiZodBody(createWorkspaceRequestSchema)
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createWorkspaceRequestSchema)) body: CreateWorkspaceRequest,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.workspaces.create(user.id, body.name, context) };
  }

  @Get(':workspaceId')
  @RequirePermission('workspace.read')
  async get(@CurrentMembership() member: WorkspaceMembership) {
    return { data: await this.workspaces.get(member) };
  }

  @Patch(':workspaceId')
  @RequirePermission('workspace.update')
  @ApiZodBody(updateWorkspaceRequestSchema)
  async update(
    @CurrentMembership() member: WorkspaceMembership,
    @Body(new ZodValidationPipe(updateWorkspaceRequestSchema)) body: UpdateWorkspaceRequest,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.workspaces.update(member, body, context) };
  }

  @Delete(':workspaceId')
  @RequirePermission('workspace.delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(deleteWorkspaceRequestSchema)
  async delete(
    @CurrentMembership() member: WorkspaceMembership,
    @Body(new ZodValidationPipe(deleteWorkspaceRequestSchema)) body: DeleteWorkspaceRequest,
    @Ctx() context: RequestContext,
  ) {
    await this.workspaces.delete(member, body.confirmName, context);
  }

  @Post(':workspaceId/transfer-ownership')
  @RequirePermission('workspace.delete')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(transferOwnershipRequestSchema)
  async transfer(
    @CurrentMembership() member: WorkspaceMembership,
    @Body(new ZodValidationPipe(transferOwnershipRequestSchema)) body: TransferOwnershipRequest,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.workspaces.transferOwnership(member, body.memberId, context) };
  }

  @Get(':workspaceId/members')
  @RequirePermission('members.read')
  async listMembers(
    @CurrentMembership() member: WorkspaceMembership,
    @Query(new ZodValidationPipe(listMembersQuerySchema.merge(offsetPaginationQuerySchema)))
    query: ListMembersQuery & OffsetPaginationQuery,
  ) {
    return this.members.list(member, query);
  }

  @Patch(':workspaceId/members/:memberId')
  @RequirePermission('members.manage')
  @ApiZodBody(updateMemberRequestSchema)
  async changeRole(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('memberId') id: string,
    @Body(new ZodValidationPipe(updateMemberRequestSchema)) body: UpdateMemberRequest,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.members.changeRole(member, id, body.role, context) };
  }

  @Delete(':workspaceId/members/:memberId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('memberId') id: string,
    @Ctx() context: RequestContext,
  ) {
    await this.members.remove(member, id, context);
  }

  @Get(':workspaceId/invitations')
  @RequirePermission('members.manage')
  async listInvitations(
    @CurrentMembership() member: WorkspaceMembership,
    @Query(new ZodValidationPipe(offsetPaginationQuerySchema)) query: OffsetPaginationQuery,
  ) {
    return this.invitations.listPending(member, query);
  }

  @Post(':workspaceId/invitations')
  @RequirePermission('members.manage')
  @ApiZodBody(createInvitationRequestSchema)
  async invite(
    @CurrentMembership() member: WorkspaceMembership,
    @Body(new ZodValidationPipe(createInvitationRequestSchema)) body: CreateInvitationRequest,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.invitations.create(member, body, context) };
  }

  @Delete(':workspaceId/invitations/:invitationId')
  @RequirePermission('members.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('invitationId') id: string,
    @Ctx() context: RequestContext,
  ) {
    await this.invitations.revoke(member, id, context);
  }
}

@ApiTags('invitations')
@Controller('invitations')
export class InvitationsController {
  constructor(@Inject(InvitationsService) private readonly invitations: InvitationsService) {}

  @Public()
  @Get(':token')
  async preview(@Param('token', new ZodValidationPipe(opaqueTokenSchema)) token: string) {
    return { data: await this.invitations.preview(token) };
  }

  @Post(':token/accept')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  async accept(
    @Param('token', new ZodValidationPipe(opaqueTokenSchema)) token: string,
    @CurrentUser() user: AuthUser,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.invitations.accept(token, user.id, context) };
  }
}
