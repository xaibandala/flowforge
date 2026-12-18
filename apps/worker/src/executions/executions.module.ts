import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaClient } from '@flowforge/database';
import { createBuiltInRegistry } from '@flowforge/nodes/executors';
import type { SafeHttpClient } from '@flowforge/node-sdk';
import { WorkflowEngine } from '@flowforge/workflow-core';
import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { NodeSafeHttpClient } from '../adapters/safe-http/index.js';
import { QueueResumeScheduler, systemClock, WorkerEventPublisher } from './adapters.js';
import {
  DEFAULT_TIMINGS,
  ExecutionProcessor,
  WORKER_TIMINGS,
  WORKFLOW_ENGINE,
} from './execution.processor.js';
import { PrismaExecutionStore } from './prisma-execution-store.js';
import { EXECUTIONS_QUEUE, executionsQueueProvider } from './queue.provider.js';
import { ReconciliationService } from './reconciliation.service.js';

/** HTTP client given to nodes; tests replace it to reach a local server. */
export const SAFE_HTTP_CLIENT = Symbol('SAFE_HTTP_CLIENT');

@Module({
  providers: [
    executionsQueueProvider,
    { provide: WORKER_TIMINGS, useValue: DEFAULT_TIMINGS },
    { provide: SAFE_HTTP_CLIENT, useFactory: () => new NodeSafeHttpClient() },
    {
      provide: WORKFLOW_ENGINE,
      inject: [PrismaClient, Redis, EXECUTIONS_QUEUE, SAFE_HTTP_CLIENT],
      useFactory: (prisma: PrismaClient, redis: Redis, queue: Queue, http: SafeHttpClient) =>
        new WorkflowEngine({
          store: new PrismaExecutionStore(prisma),
          events: new WorkerEventPublisher(prisma, redis),
          registry: createBuiltInRegistry(),
          clock: systemClock,
          scheduler: new QueueResumeScheduler(queue),
          http,
        }),
    },
    ExecutionProcessor,
    ReconciliationService,
  ],
  exports: [ExecutionProcessor, ReconciliationService, EXECUTIONS_QUEUE, WORKER_TIMINGS],
})
export class ExecutionsModule implements OnApplicationShutdown {
  constructor(@Inject(EXECUTIONS_QUEUE) private readonly queue: Queue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
