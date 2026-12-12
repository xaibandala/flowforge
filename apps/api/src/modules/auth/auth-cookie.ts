import { HttpStatus } from '@nestjs/common';
import { API_PREFIX, ErrorCode } from '@flowforge/shared-types';
import { type Env } from '@flowforge/server-common';
import type { CookieOptions, Request, Response } from 'express';
import { AppException } from '../../common/errors/app-exception.js';

export const REFRESH_COOKIE = 'ff_refresh';

/** The cookie is only ever sent to the auth routes (api-specification.md §1.2). */
function cookieOptions(env: Env): CookieOptions {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: `/${API_PREFIX}/auth`,
  };
}

export function setRefreshCookie(response: Response, env: Env, token: string, expiresAt: Date) {
  response.cookie(REFRESH_COOKIE, token, { ...cookieOptions(env), expires: expiresAt });
}

export function clearRefreshCookie(response: Response, env: Env) {
  response.clearCookie(REFRESH_COOKIE, cookieOptions(env));
}

export function readRefreshCookie(request: Request): string | undefined {
  const value: unknown = (request.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length > 0 && value.length <= 128 ? value : undefined;
}

/**
 * CSRF protection for the cookie-authenticated routes (refresh, logout): the request must
 * come from the web app's own origin. Browsers always send `Origin` on cross-site POSTs.
 */
export function assertTrustedOrigin(request: Request, env: Env): void {
  const origin = request.headers.origin;
  if (origin !== new URL(env.APP_URL).origin) {
    throw new AppException(
      ErrorCode.INVALID_ORIGIN,
      'Request origin is not allowed.',
      HttpStatus.FORBIDDEN,
    );
  }
}
