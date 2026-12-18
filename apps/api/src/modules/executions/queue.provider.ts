import type { Provider } from '@nestjs/common';
import {
  type Env,
  EXECUTION_JOB_OPTIONS,
  type ExecutionJob,
  QUEUE_NAMES,
} from '@flowforge/server-common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { ENV } from '../../infrastructure/infrastructure.module.js';

export const EXECUTIONS_QUEUE = Symbol('EXECUTIONS_QUEUE');

/** Producer side of the `executions` queue (system architecture §4.1). */
export const executionsQueueProvider: Provider = {
  provide: EXECUTIONS_QUEUE,
  inject: [Redis, ENV],
  useFactory: (redis: Redis, env: Env) =>
    new Queue<ExecutionJob>(QUEUE_NAMES.executions, {
      connection: redis,
      prefix: env.QUEUE_PREFIX,
      defaultJobOptions: EXECUTION_JOB_OPTIONS,
    }),
};
