import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PrismaClient, type Prisma } from '@flowforge/database';
import { ErrorCode } from '@flowforge/shared-types';
import { AppException } from '../../common/errors/app-exception.js';
import type { RequestContext } from '../../common/http/request-context.js';
import { AuditService } from '../audit/audit.service.js';
import { createOpaqueToken, hashOpaqueToken } from './opaque-token.js';

export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface IssuedRefreshToken {
  token: string;
  familyId: string;
  userId: string;
  expiresAt: Date;
}

/**
 * Refresh tokens with rotation and reuse detection (risk R15).
 *
 * Every login starts a token family. Each refresh marks the presented token used and
 * issues a new one in the same family. If a used token is presented again, someone
 * holds a copy (theft or replay), so the whole family is revoked and that session ends.
 */
@Injectable()
export class RefreshTokenService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Starts a new session (family) or continues an existing one. */
  async issue(
    userId: string,
    context: RequestContext,
    familyId: string = randomUUID(),
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<IssuedRefreshToken> {
    const { token, hash } = createOpaqueToken();
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
    await db.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: hash,
        expiresAt,
        userAgent: context.userAgent,
        ipAddress: context.ipAddress,
      },
    });
    return { token, familyId, userId, expiresAt };
  }

  async rotate(token: string, context: RequestContext): Promise<IssuedRefreshToken> {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashOpaqueToken(token) },
    });
    const now = new Date();
    if (!record || record.revokedAt || record.expiresAt <= now) throw invalidRefreshToken();
    if (record.usedAt) return this.handleReuse(record.userId, record.familyId, context);

    const rotated = await this.prisma.$transaction(async (tx) => {
      // Conditional update: of two concurrent refreshes with the same token, only one wins.
      const claimed = await tx.refreshToken.updateMany({
        where: { id: record.id, usedAt: null, revokedAt: null },
        data: { usedAt: now },
      });
      if (claimed.count === 0) return null;
      return this.issue(record.userId, context, record.familyId, tx);
    });
    return rotated ?? this.handleReuse(record.userId, record.familyId, context);
  }

  /** Ends one session. Returns the user ID when the token was known. */
  async revokeByToken(token: string): Promise<{ userId: string; familyId: string } | null> {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashOpaqueToken(token) },
      select: { userId: true, familyId: true },
    });
    if (!record) return null;
    await this.revokeFamily(record.familyId);
    return record;
  }

  async revokeFamily(familyId: string, db: Prisma.TransactionClient = this.prisma): Promise<void> {
    await db.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Ends every session of a user, optionally keeping one (the caller's). */
  async revokeAllForUser(
    userId: string,
    exceptFamilyId?: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await db.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptFamilyId ? { familyId: { not: exceptFamilyId } } : {}),
      },
      data: { revokedAt: new Date() },
    });
  }

  private async handleReuse(
    userId: string,
    familyId: string,
    context: RequestContext,
  ): Promise<never> {
    await this.revokeFamily(familyId);
    await this.audit.record({
      action: 'auth.token_reuse_detected',
      actorUserId: userId,
      metadata: { familyId },
      context,
    });
    throw new AppException(
      ErrorCode.REFRESH_TOKEN_REUSED,
      'This session was ended for security reasons. Please log in again.',
      HttpStatus.UNAUTHORIZED,
    );
  }
}

export function invalidRefreshToken(): AppException {
  return new AppException(
    ErrorCode.INVALID_REFRESH_TOKEN,
    'The session has expired. Please log in again.',
    HttpStatus.UNAUTHORIZED,
  );
}
