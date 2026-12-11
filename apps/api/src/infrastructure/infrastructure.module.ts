import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createPrismaClient, PrismaClient } from '@flowforge/database';
import { type Env, loadEnv } from '@flowforge/server-common';
import { Redis } from 'ioredis';

/** Injection token for the validated environment. */
export const ENV = Symbol('ENV');

/**
 * Shared infrastructure clients (validated config, MySQL, Redis), available to every module.
 */
@Global()
@Module({
  providers: [
    { provide: ENV, useFactory: (): Env => loadEnv() },
    {
      provide: PrismaClient,
      inject: [ENV],
      useFactory: (env: Env) => createPrismaClient(env.DATABASE_URL),
    },
    {
      provide: Redis,
      inject: [ENV],
      // maxRetriesPerRequest: null is required by BullMQ, which will share this setup (Phase 8).
      useFactory: (env: Env) => new Redis(env.REDIS_URL, { maxRetriesPerRequest: null }),
    },
  ],
  exports: [ENV, PrismaClient, Redis],
})
export class InfrastructureModule implements OnApplicationShutdown {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(Redis) private readonly redis: Redis,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.prisma.$disconnect(), this.redis.quit()]);
  }
}
