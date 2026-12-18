import {
  All,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { hasPermission } from '@flowforge/shared-types';
import { Public } from '../../common/auth/auth-user.js';
import { Ctx, type RequestContext } from '../../common/http/request-context.js';
import {
  CurrentMembership,
  RequirePermission,
  type WorkspaceMembership,
} from '../../common/workspaces/workspace-access.guard.js';
import type { RequestWithRawBody } from './raw-body.middleware.js';
import { WebhookEndpointsService } from './webhook-endpoints.service.js';
import { WebhookIntakeService } from './webhook-intake.service.js';

@ApiTags('webhooks')
@ApiBearerAuth()
@Controller('workspaces/:workspaceId/workflows/:workflowId/webhooks')
export class WebhookEndpointsController {
  constructor(
    @Inject(WebhookEndpointsService) private readonly endpoints: WebhookEndpointsService,
  ) {}

  /** T1: signing secrets only for members who may publish. */
  @Get()
  @RequirePermission('workflows.read')
  list(@CurrentMembership() member: WorkspaceMembership, @Param('workflowId') workflowId: string) {
    return this.endpoints.list(member, workflowId, hasPermission(member.role, 'workflows.publish'));
  }

  /** T2 */
  @Post(':nodeId/rotate-secret')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('workflows.publish')
  rotate(
    @CurrentMembership() member: WorkspaceMembership,
    @Param('workflowId') workflowId: string,
    @Param('nodeId') nodeId: string,
    @Ctx() context: RequestContext,
  ) {
    return this.endpoints.rotateSecret(member, workflowId, nodeId, context);
  }
}

/** T3: public intake. Authenticated by the signature, not a token. */
@ApiTags('webhooks')
@Public()
@Controller('webhooks')
export class WebhookIntakeController {
  constructor(@Inject(WebhookIntakeService) private readonly intake: WebhookIntakeService) {}

  @All(':publicId')
  @HttpCode(HttpStatus.ACCEPTED)
  receive(@Param('publicId') publicId: string, @Req() request: RequestWithRawBody) {
    return this.intake.receive({
      publicId,
      method: request.method,
      headers: request.headers,
      query: request.query as Record<string, unknown>,
      rawBody: request.rawBody ?? Buffer.alloc(0),
    });
  }
}
