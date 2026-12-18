import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';

/** Failed sign-ins allowed in the window before the email is locked. */
export const LOCKOUT_MAX_FAILURES = 10;
export const LOCKOUT_WINDOW_SECONDS = 15 * 60;
export const LOCKOUT_SECONDS = 15 * 60;

/**
 * Locks sign-in for an email after repeated wrong passwords (R15, Phase 13). It counts per
 * email whether or not an account exists, so a lock reveals nothing. Keys hold a hash, not
 * the address. The per-IP throttle on the route still limits attempts across many emails.
 */
@Injectable()
export class LoginLockout {
  constructor(@Inject(Redis) private readonly redis: Redis) {}

  private keys(email: string) {
    const id = createHash('sha256').update(email.toLowerCase()).digest('hex');
    return { failures: `ff:lockout:failures:${id}`, lock: `ff:lockout:lock:${id}` };
  }

  /** Seconds left on the lock, or 0 when sign-in is allowed. */
  async lockedFor(email: string): Promise<number> {
    const ttl = await this.redis.ttl(this.keys(email).lock);
    return ttl > 0 ? ttl : 0;
  }

  /** Counts a failure; returns true when this failure locked the email. */
  async fail(email: string): Promise<boolean> {
    const keys = this.keys(email);
    const [[, count]] = (await this.redis
      .multi()
      .incr(keys.failures)
      .expire(keys.failures, LOCKOUT_WINDOW_SECONDS, 'NX')
      .exec()) as [[unknown, number], unknown];
    if (count < LOCKOUT_MAX_FAILURES) return false;
    await this.redis.multi().set(keys.lock, '1', 'EX', LOCKOUT_SECONDS).del(keys.failures).exec();
    return true;
  }

  /** After a successful sign-in or a password reset. */
  async clear(email: string): Promise<void> {
    const keys = this.keys(email);
    await this.redis.del(keys.failures, keys.lock);
  }
}
