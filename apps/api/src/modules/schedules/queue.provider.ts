import type { Provider } from '@nestjs/common';
import { type Env, QUEUE_NAMES, type TriggerJob } from '@flowforge/server-common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { ENV } from '../../infrastructure/infrastructure.module.js';

export const TRIGGERS_QUEUE = Symbol('TRIGGERS_QUEUE');

/** Producer side of the `triggers` queue: the API only registers job schedulers on it. */
export const triggersQueueProvider: Provider = {
  provide: TRIGGERS_QUEUE,
  inject: [Redis, ENV],
  useFactory: (redis: Redis, env: Env) =>
    new Queue<TriggerJob>(QUEUE_NAMES.triggers, { connection: redis, prefix: env.QUEUE_PREFIX }),
};
