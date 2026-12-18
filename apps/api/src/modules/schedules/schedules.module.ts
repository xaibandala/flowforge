import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { TRIGGERS_QUEUE, triggersQueueProvider } from './queue.provider.js';
import { ScheduledTriggersService } from './scheduled-triggers.service.js';

@Module({
  providers: [triggersQueueProvider, ScheduledTriggersService],
  exports: [TRIGGERS_QUEUE, ScheduledTriggersService],
})
export class SchedulesModule implements OnApplicationShutdown {
  constructor(@Inject(TRIGGERS_QUEUE) private readonly queue: Queue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
