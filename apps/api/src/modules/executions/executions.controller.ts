import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  executeWorkflowSchema,
  listExecutionLogsQuerySchema,
  listExecutionsQuerySchema,
  type ExecuteWorkflowRequest,
  type ListExecutionLogsQuery,
  type ListExecutionsQuery,
  statsQuerySchema,
  type StatsQuery,
} from '@flowforge/shared-types';
import {
  CurrentMembership,
  RequirePermission,
  type WorkspaceMembership,
} from '../../common/workspaces/workspace-access.guard.js';
import { ApiZodBody } from '../../common/validation/api-zod-body.decorator.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { StatsService } from './stats.service.js';
import { ExecutionsService } from './executions.service.js';

@ApiTags('executions')
@ApiBearerAuth()
@Controller('workspaces/:workspaceId/workflows')
export class WorkflowRunsController {
  constructor(@Inject(ExecutionsService) private readonly executions: ExecutionsService) {}

  /** F13 */
  @Post(':workflowId/execute')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('executions.run')
  @ApiZodBody(executeWorkflowSchema)
  execute(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') workflowId: string,
    @Body(new ZodValidationPipe(executeWorkflowSchema)) body: ExecuteWorkflowRequest,
  ) {
    return this.executions.execute(member, workflowId, body);
  }
}

@ApiTags('executions')
@ApiBearerAuth()
@Controller('workspaces/:workspaceId/executions')
export class ExecutionsController {
  constructor(@Inject(ExecutionsService) private readonly executions: ExecutionsService) {}

  /** E1 */
  @Get()
  @RequirePermission('executions.read')
  list(
    @CurrentMembership() member: WorkspaceMembership,
    @Query(new ZodValidationPipe(listExecutionsQuerySchema)) query: ListExecutionsQuery,
  ) {
    return this.executions.list(member, query);
  }

  /** E2 */
  @Get(':executionId')
  @RequirePermission('executions.read')
  get(@CurrentMembership() member: WorkspaceMembership, @Param('executionId') id: string) {
    return this.executions.get(member, id);
  }

  /** E3 */
  @Get(':executionId/nodes/:nodeId')
  @RequirePermission('executions.read')
  node(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('executionId') id: string,
    @Param('nodeId') nodeId: string,
  ) {
    return this.executions.node(member, id, nodeId);
  }

  /** E4 */
  @Get(':executionId/logs')
  @RequirePermission('executions.read')
  logs(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('executionId') id: string,
    @Query(new ZodValidationPipe(listExecutionLogsQuerySchema)) query: ListExecutionLogsQuery,
  ) {
    return this.executions.logs(member, id, query);
  }

  /** E5 */
  @Post(':executionId/cancel')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('executions.run')
  cancel(@CurrentMembership() member: WorkspaceMembership, @Param('executionId') id: string) {
    return this.executions.cancel(member, id);
  }

  /** E6 */
  @Post(':executionId/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('executions.run')
  retry(@CurrentMembership() member: WorkspaceMembership, @Param('executionId') id: string) {
    return this.executions.retry(member, id);
  }
}

/** S1 */
@Controller('workspaces/:workspaceId/stats')
export class StatsController {
  constructor(@Inject(StatsService) private readonly stats: StatsService) {}

  @Get()
  @RequirePermission('executions.read')
  async get(
    @CurrentMembership() member: WorkspaceMembership,
    @Query(new ZodValidationPipe(statsQuerySchema)) query: StatsQuery,
  ) {
    return { data: await this.stats.get(member.workspaceId, query) };
  }
}
