import { Inject, Injectable } from '@nestjs/common';
import { type Env } from '@flowforge/server-common';
import { errors, jwtVerify, SignJWT } from 'jose';
import type { AuthUser } from '../../common/auth/auth-user.js';
import { ENV } from '../../infrastructure/infrastructure.module.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const ISSUER = 'flowforge';
const AUDIENCE = 'flowforge-api';

export class AccessTokenExpiredError extends Error {
  override name = 'AccessTokenExpiredError';
}

/**
 * Short-lived JWT access tokens (HS256, 15 minutes). Claims: `sub` = user ID,
 * `sid` = refresh token family. The workspace role is deliberately not included,
 * so role changes apply on the next request.
 */
@Injectable()
export class AccessTokenService {
  private readonly key: Uint8Array;

  constructor(@Inject(ENV) env: Env) {
    this.key = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
  }

  async sign(user: AuthUser): Promise<string> {
    return new SignJWT({ sid: user.sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
      .sign(this.key);
  }

  async verify(token: string): Promise<AuthUser> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
      if (typeof payload.sub !== 'string' || typeof payload['sid'] !== 'string') {
        throw new Error('Missing claims');
      }
      return { id: payload.sub, sessionId: payload['sid'] };
    } catch (error) {
      if (error instanceof errors.JWTExpired) throw new AccessTokenExpiredError();
      throw error;
    }
  }
}
