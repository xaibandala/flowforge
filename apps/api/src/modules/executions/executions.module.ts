import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { AuthModule } from '../auth/auth.module.js';
import {
  ExecutionsController,
  StatsController,
  WorkflowRunsController,
} from './executions.controller.js';
import { StatsService } from './stats.service.js';
import { ExecutionsService } from './executions.service.js';
import { EXECUTIONS_QUEUE, executionsQueueProvider } from './queue.provider.js';

@Module({
  imports: [AuthModule],
  controllers: [WorkflowRunsController, ExecutionsController, StatsController],
  providers: [executionsQueueProvider, ExecutionsService, StatsService],
  exports: [EXECUTIONS_QUEUE, ExecutionsService],
})
export class ExecutionsModule implements OnApplicationShutdown {
  constructor(@Inject(EXECUTIONS_QUEUE) private readonly queue: Queue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
