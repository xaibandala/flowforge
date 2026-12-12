import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@flowforge/shared-types';
import { AppException } from '../errors/app-exception.js';
import {
  AccessTokenService,
  AccessTokenExpiredError,
} from '../../modules/auth/access-token.service.js';
import { type AuthenticatedRequest, IS_PUBLIC } from './auth-user.js';

/**
 * Global guard: every route needs a valid bearer access token unless marked @Public().
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AccessTokenService) private readonly accessTokens: AccessTokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
    if (!token) throw unauthenticated('Authentication is required.');

    try {
      request.user = await this.accessTokens.verify(token);
      return true;
    } catch (error) {
      if (error instanceof AccessTokenExpiredError) {
        throw new AppException(
          ErrorCode.TOKEN_EXPIRED,
          'The access token has expired.',
          HttpStatus.UNAUTHORIZED,
        );
      }
      throw unauthenticated('The access token is invalid.');
    }
  }
}

function unauthenticated(message: string): AppException {
  return new AppException(ErrorCode.UNAUTHENTICATED, message, HttpStatus.UNAUTHORIZED);
}
