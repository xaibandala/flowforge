import { Inject, Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

/**
 * Rate limits keyed by something other than the caller, such as an email address
 * (forgot-password: 3 per hour per email). Uses the same Redis counters as the throttler.
 */
@Injectable()
export class RateLimiter {
  private readonly storage: RedisThrottlerStorage;

  constructor(@Inject(Redis) redis: Redis) {
    this.storage = new RedisThrottlerStorage(redis, 'ff:ratelimit');
  }

  /** Counts one attempt. Returns false when the limit for this window is already used up. */
  async consume(key: string, limit: number, windowMs: number): Promise<boolean> {
    const record = await this.storage.increment(key, windowMs, limit, windowMs, 'custom');
    return !record.isBlocked;
  }
}
