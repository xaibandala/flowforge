import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { TagsService } from './tags.service.js';
import { WorkflowsController, TagsController } from './workflows.controller.js';
import { WorkflowsService } from './workflows.service.js';

@Module({
  imports: [AuthModule],
  controllers: [WorkflowsController, TagsController],
  providers: [WorkflowsService, TagsService],
})
export class WorkflowsModule {}
