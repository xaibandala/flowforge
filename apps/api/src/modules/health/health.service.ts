import { Inject, Injectable } from '@nestjs/common';
import { pingDatabase, PrismaClient } from '@flowforge/database';
import { type DependencyStatus, type HealthStatus, summarizeHealth } from '@flowforge/shared-types';
import { Redis } from 'ioredis';

/** A readiness check never waits longer than this for one dependency. */
const CHECK_TIMEOUT_MS = 2_000;

@Injectable()
export class HealthService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(Redis) private readonly redis: Redis,
  ) {}

  async readiness(): Promise<HealthStatus> {
    const [mysql, redis] = await Promise.all([
      check(() => pingDatabase(this.prisma)),
      check(async () => (await this.redis.ping()) === 'PONG'),
    ]);
    return summarizeHealth('api', { mysql, redis });
  }
}

async function check(probe: () => Promise<boolean>): Promise<DependencyStatus> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), CHECK_TIMEOUT_MS);
  });
  try {
    return (await Promise.race([probe(), timeout])) ? 'up' : 'down';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}
