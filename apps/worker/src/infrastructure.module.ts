import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type Env, loadEnv } from '@flowforge/server-common';
import { Redis } from 'ioredis';

/** Injection token for the validated environment. */
export const ENV = Symbol('ENV');

/**
 * Infrastructure clients for the worker. MySQL access (Prisma) is added in Phase 8,
 * when the worker starts executing workflows.
 */
@Global()
@Module({
  providers: [
    { provide: ENV, useFactory: (): Env => loadEnv() },
    {
      provide: Redis,
      inject: [ENV],
      // BullMQ workers require maxRetriesPerRequest: null (Phase 8).
      useFactory: (env: Env) => new Redis(env.REDIS_URL, { maxRetriesPerRequest: null }),
    },
  ],
  exports: [ENV, Redis],
})
export class InfrastructureModule implements OnApplicationShutdown {
  constructor(@Inject(Redis) private readonly redis: Redis) {}

  async onApplicationShutdown(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
