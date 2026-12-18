import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ExecutionsModule } from '../executions/executions.module.js';
import { WebhookEndpointsController, WebhookIntakeController } from './webhooks.controller.js';
import { WebhookEndpointsService } from './webhook-endpoints.service.js';
import { WebhookIntakeService } from './webhook-intake.service.js';

@Module({
  imports: [AuthModule, ExecutionsModule],
  controllers: [WebhookEndpointsController, WebhookIntakeController],
  providers: [WebhookEndpointsService, WebhookIntakeService],
  exports: [WebhookEndpointsService],
})
export class WebhooksModule {}
