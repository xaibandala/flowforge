import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createPrismaClient, PrismaClient } from '@flowforge/database';
import { type Env, loadEnv } from '@flowforge/server-common';
import { Redis } from 'ioredis';

/** Injection token for the validated environment. */
export const ENV = Symbol('ENV');

/** Infrastructure clients for the worker: validated config, MySQL and Redis. */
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
      // BullMQ workers require maxRetriesPerRequest: null.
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
