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
  type CreateCredentialRequest,
  createCredentialSchema,
  type ListCredentialsQuery,
  listCredentialsQuerySchema,
  type UpdateCredentialRequest,
  updateCredentialSchema,
} from '@flowforge/shared-types';
import { Ctx, type RequestContext } from '../../common/http/request-context.js';
import { ApiZodBody } from '../../common/validation/api-zod-body.decorator.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CurrentMembership,
  RequirePermission,
  type WorkspaceMembership,
} from '../../common/workspaces/workspace-access.guard.js';
import { CredentialsService } from './credentials.service.js';

@ApiTags('credentials')
@ApiBearerAuth()
@Controller('workspaces/:workspaceId/credentials')
export class CredentialsController {
  constructor(@Inject(CredentialsService) private readonly credentials: CredentialsService) {}

  /** C1 */
  @Get()
  @RequirePermission('credentials.read')
  list(
    @CurrentMembership() member: WorkspaceMembership,
    @Query(new ZodValidationPipe(listCredentialsQuerySchema)) query: ListCredentialsQuery,
  ) {
    return this.credentials.list(member, query);
  }

  /** C2 */
  @Post()
  @RequirePermission('credentials.write')
  @ApiZodBody(createCredentialSchema)
  async create(
    @CurrentMembership() member: WorkspaceMembership,
    @Body(new ZodValidationPipe(createCredentialSchema)) body: CreateCredentialRequest,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.credentials.create(member, body, context) };
  }

  /** C3 */
  @Get(':credentialId')
  @RequirePermission('credentials.read')
  async get(@CurrentMembership() member: WorkspaceMembership, @Param('credentialId') id: string) {
    return { data: await this.credentials.get(member, id) };
  }

  /** C4 */
  @Patch(':credentialId')
  @RequirePermission('credentials.write')
  @ApiZodBody(updateCredentialSchema)
  async update(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('credentialId') id: string,
    @Body(new ZodValidationPipe(updateCredentialSchema)) body: UpdateCredentialRequest,
    @Ctx() context: RequestContext,
  ) {
    return { data: await this.credentials.update(member, id, body, context) };
  }

  /** C5 */
  @Delete(':credentialId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('credentials.write')
  async remove(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('credentialId') id: string,
    @Ctx() context: RequestContext,
  ) {
    await this.credentials.remove(member, id, context);
  }

  /** C6 */
  @Post(':credentialId/test')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('credentials.write')
  async test(@CurrentMembership() member: WorkspaceMembership, @Param('credentialId') id: string) {
    return { data: await this.credentials.test(member, id) };
  }
}
