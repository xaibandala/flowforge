import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PrismaClient, type Prisma, type UserTokenType } from '@flowforge/database';
import { ErrorCode } from '@flowforge/shared-types';
import { AppException } from '../../common/errors/app-exception.js';
import { createOpaqueToken, hashOpaqueToken } from './opaque-token.js';

const TTL_MS: Record<UserTokenType, number> = {
  EMAIL_VERIFICATION: 24 * 60 * 60 * 1000,
  PASSWORD_RESET: 60 * 60 * 1000,
};

/** Single-use email tokens for verification and password reset (schema.md §3.3). */
@Injectable()
export class UserTokenService {
  constructor(@Inject(PrismaClient) private readonly prisma: PrismaClient) {}

  /** Issues a new token. Older unused tokens of the same type stop working. */
  async issue(
    userId: string,
    type: UserTokenType,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<string> {
    const now = new Date();
    await db.userToken.updateMany({
      where: { userId, type, usedAt: null },
      data: { usedAt: now },
    });
    const { token, hash } = createOpaqueToken();
    await db.userToken.create({
      data: { userId, type, tokenHash: hash, expiresAt: new Date(now.getTime() + TTL_MS[type]) },
    });
    return token;
  }

  /** Marks the token used and returns its user. Each token works exactly once. */
  async consume(
    token: string,
    type: UserTokenType,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<string> {
    const now = new Date();
    const record = await db.userToken.findUnique({ where: { tokenHash: hashOpaqueToken(token) } });
    if (!record || record.type !== type || record.usedAt || record.expiresAt <= now) {
      throw invalidToken();
    }
    const claimed = await db.userToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: now },
    });
    if (claimed.count === 0) throw invalidToken();
    return record.userId;
  }
}

function invalidToken(): AppException {
  return new AppException(
    ErrorCode.INVALID_OR_EXPIRED_TOKEN,
    'This link is invalid or has expired.',
    HttpStatus.BAD_REQUEST,
  );
}
