import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { type Env } from '@flowforge/server-common';
import { Redis } from 'ioredis';
import { ENV } from './infrastructure.module.js';

/** How long the worker waits for Redis at startup before giving up. */
export const REDIS_STARTUP_TIMEOUT_MS = 10_000;

export class WorkerStartupError extends Error {
  override name = 'WorkerStartupError';
}

/**
 * Confirms the worker can reach Redis before it reports ready. Queue processors
 * (Phase 8) are registered after this check succeeds.
 */
@Injectable()
export class StartupService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Worker');

  constructor(
    @Inject(Redis) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.waitForRedis();
    this.logger.log({ concurrency: this.env.WORKER_CONCURRENCY }, 'Worker ready');
  }

  async waitForRedis(timeoutMs: number = REDIS_STARTUP_TIMEOUT_MS): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new WorkerStartupError(`Redis not reachable within ${timeoutMs} ms`)),
        timeoutMs,
      );
    });
    try {
      const reply = await Promise.race([this.redis.ping(), timeout]);
      if (reply !== 'PONG') throw new WorkerStartupError(`Unexpected Redis reply: ${reply}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
