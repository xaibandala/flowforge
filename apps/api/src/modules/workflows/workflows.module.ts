import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CredentialsModule } from '../credentials/credentials.module.js';
import { SchedulesModule } from '../schedules/schedules.module.js';
import { WebhooksModule } from '../webhooks/webhooks.module.js';
import { TagsService } from './tags.service.js';
import { WorkflowsController, TagsController } from './workflows.controller.js';
import { WorkflowsService } from './workflows.service.js';

@Module({
  imports: [AuthModule, WebhooksModule, SchedulesModule, CredentialsModule],
  controllers: [WorkflowsController, TagsController],
  providers: [WorkflowsService, TagsService],
})
export class WorkflowsModule {}
