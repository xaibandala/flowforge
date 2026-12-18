import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { ExecutionsModule } from '../executions/executions.module.js';
import { TRIGGERS_QUEUE, triggersQueueProvider } from './queue.provider.js';
import { ScheduleProcessor } from './schedule.processor.js';
import { ScheduleService } from './schedule.service.js';

@Module({
  imports: [ExecutionsModule],
  providers: [triggersQueueProvider, ScheduleService, ScheduleProcessor],
  exports: [ScheduleService, ScheduleProcessor, TRIGGERS_QUEUE],
})
export class SchedulesModule implements OnApplicationShutdown {
  constructor(@Inject(TRIGGERS_QUEUE) private readonly queue: Queue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
