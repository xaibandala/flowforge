import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { AuthenticatedRequest } from '../auth/auth-user.js';

/**
 * Rate limits per user when signed in and per IP otherwise (api-specification.md §1.6).
 * Registered after JwtAuthGuard, so `request.user` is already set.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(request: Record<string, unknown>): Promise<string> {
    const { user, ip } = request as unknown as AuthenticatedRequest;
    return user ? `user:${user.id}` : `ip:${ip ?? 'unknown'}`;
  }
}
