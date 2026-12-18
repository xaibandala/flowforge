import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PrismaClient, type User as UserRecord } from '@flowforge/database';
import {
  type AuthResponse,
  DEV_ADMIN_EMAIL,
  ErrorCode,
  type LoginRequest,
  type MeResponse,
  type RegisterRequest,
  type ResetPasswordRequest,
  type User,
} from '@flowforge/shared-types';
import { AppException } from '../../common/errors/app-exception.js';
import { type Env } from '@flowforge/server-common';
import { ENV } from '../../infrastructure/infrastructure.module.js';
import { isUniqueViolation } from '../../common/errors/prisma-errors.js';
import type { RequestContext } from '../../common/http/request-context.js';
import { LoginLockout } from './login-lockout.service.js';
import { RateLimiter } from '../../common/throttling/rate-limiter.js';
import { AuditService } from '../audit/audit.service.js';
import { passwordResetEmail, verificationEmail } from '../mail/mail-templates.js';
import { MailService } from '../mail/mail.service.js';
import { createWorkspaceWithOwner } from '../workspaces/workspace-factory.js';
import { toWorkspaceSummaryDto } from '../workspaces/workspace.mapper.js';
import { AccessTokenService } from './access-token.service.js';
import { PasswordService } from './password.service.js';
import { type IssuedRefreshToken, RefreshTokenService } from './refresh-token.service.js';
import { toUserDto } from './user.mapper.js';
import { UserTokenService } from './user-token.service.js';

/** A successful login: the response body plus the refresh token for the cookie. */
export interface SessionResult {
  body: AuthResponse;
  refresh: IssuedRefreshToken;
}

const HOUR_MS = 60 * 60 * 1000;

export function resolveLoginEmail(email: string, environment: Env['NODE_ENV']): string {
  return email === 'admin' && environment === 'development' ? DEV_ADMIN_EMAIL : email;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(AccessTokenService) private readonly accessTokens: AccessTokenService,
    @Inject(RefreshTokenService) private readonly refreshTokens: RefreshTokenService,
    @Inject(UserTokenService) private readonly userTokens: UserTokenService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RateLimiter) private readonly rateLimiter: RateLimiter,
    @Inject(LoginLockout) private readonly lockout: LoginLockout,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** A1: creates the account and a personal workspace, then sends the verification email. */
  async register(input: RegisterRequest, context: RequestContext): Promise<SessionResult> {
    this.assertNotCommon(input.password);
    const passwordHash = await this.passwords.hash(input.password);

    let created: { user: UserRecord; verificationToken: string; refresh: IssuedRefreshToken };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { email: input.email, name: input.name, passwordHash, lastLoginAt: new Date() },
        });
        await createWorkspaceWithOwner(tx, {
          name: `${input.name}'s workspace`.slice(0, 100),
          ownerId: user.id,
          isPersonal: true,
        });
        const verificationToken = await this.userTokens.issue(user.id, 'EMAIL_VERIFICATION', tx);
        const refresh = await this.refreshTokens.issue(user.id, context, undefined, tx);
        await this.audit.record({ action: 'auth.registered', actorUserId: user.id, context }, tx);
        return { user, verificationToken, refresh };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppException(
          ErrorCode.EMAIL_TAKEN,
          'An account with this email already exists.',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }

    await this.sendVerificationEmail(created.user, created.verificationToken);
    return this.session(created.user, created.refresh);
  }

  /** A2 */
  async login(input: LoginRequest, context: RequestContext): Promise<SessionResult> {
    const email = resolveLoginEmail(input.email, this.env.NODE_ENV);
    const lockedFor = await this.lockout.lockedFor(email);
    if (lockedFor)
      throw new AppException(
        ErrorCode.ACCOUNT_LOCKED,
        `Too many failed sign-ins. Try again in ${Math.ceil(lockedFor / 60)} minutes, or reset your password.`,
        HttpStatus.TOO_MANY_REQUESTS,
        { retryAfterSeconds: lockedFor },
      );
    const user = await this.prisma.user.findUnique({ where: { email } });
    const valid = user
      ? await this.passwords.verify(user.passwordHash, input.password)
      : await this.passwords.verifyDummy(input.password);

    if (!user || !valid) {
      const locked = await this.lockout.fail(email);
      await this.audit.record({
        action: locked ? 'auth.locked' : 'auth.login_failed',
        actorUserId: user?.id ?? null,
        metadata: { reason: user ? 'wrong_password' : 'unknown_email' },
        context,
      });
      throw new AppException(
        ErrorCode.INVALID_CREDENTIALS,
        'The email or password is incorrect.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    await this.lockout.clear(email);
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    const refresh = await this.refreshTokens.issue(user.id, context);
    await this.audit.record({ action: 'auth.login', actorUserId: user.id, context });
    return this.session(updated, refresh);
  }

  /** A3 */
  async refresh(
    token: string,
    context: RequestContext,
  ): Promise<{ accessToken: string; refresh: IssuedRefreshToken }> {
    const refresh = await this.refreshTokens.rotate(token, context);
    const accessToken = await this.accessTokens.sign({
      id: refresh.userId,
      sessionId: refresh.familyId,
    });
    return { accessToken, refresh };
  }

  /** A4 */
  async logout(token: string | undefined, allDevices: boolean, context: RequestContext) {
    if (!token) return;
    const session = await this.refreshTokens.revokeByToken(token);
    if (!session) return;
    if (allDevices) await this.refreshTokens.revokeAllForUser(session.userId);
    await this.audit.record({
      action: allDevices ? 'auth.logout_all' : 'auth.logout',
      actorUserId: session.userId,
      context,
    });
  }

  /** A5 */
  async verifyEmail(token: string, context: RequestContext): Promise<User> {
    const user = await this.prisma.$transaction(async (tx) => {
      const userId = await this.userTokens.consume(token, 'EMAIL_VERIFICATION', tx);
      return tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    });
    await this.audit.record({ action: 'auth.email_verified', actorUserId: user.id, context });
    return toUserDto(user);
  }

  /** A6 */
  async resendVerification(userId: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.emailVerifiedAt) {
      throw new AppException(
        ErrorCode.ALREADY_VERIFIED,
        'This email address is already verified.',
        HttpStatus.CONFLICT,
      );
    }
    if (!(await this.rateLimiter.consume(`verify:${user.email}`, 3, HOUR_MS))) {
      throw new AppException(
        ErrorCode.RATE_LIMITED,
        'Too many emails requested. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const token = await this.userTokens.issue(user.id, 'EMAIL_VERIFICATION');
    await this.sendVerificationEmail(user, token);
  }

  /** A7: always succeeds from the caller's view, so it never reveals whether an account exists. */
  async forgotPassword(email: string, context: RequestContext): Promise<void> {
    if (!(await this.rateLimiter.consume(`reset:${email}`, 3, HOUR_MS))) return;
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) return;

    const token = await this.userTokens.issue(user.id, 'PASSWORD_RESET');
    await this.mail.send(
      passwordResetEmail(user.email, user.name, this.mail.appUrl('/reset-password', { token })),
    );
    await this.audit.record({
      action: 'auth.password_reset_requested',
      actorUserId: user.id,
      context,
    });
  }

  /** A8: sets the new password and ends every session. */
  async resetPassword(input: ResetPasswordRequest, context: RequestContext): Promise<void> {
    this.assertNotCommon(input.password);
    const passwordHash = await this.passwords.hash(input.password);
    await this.prisma
      .$transaction(async (tx) => {
        const userId = await this.userTokens.consume(input.token, 'PASSWORD_RESET', tx);
        await tx.user.update({ where: { id: userId }, data: { passwordHash } });
        await this.refreshTokens.revokeAllForUser(userId, undefined, tx);
        await this.audit.record(
          { action: 'auth.password_reset', actorUserId: userId, context },
          tx,
        );
        return userId;
      })
      .then(async (userId) => {
        // A reset proves control of the address, so it lifts a lock.
        const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
        await this.lockout.clear(user.email);
      });
  }

  /** A9 */
  async me(userId: string): Promise<MeResponse> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        memberships: {
          include: { workspace: { include: { _count: { select: { members: true } } } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    return {
      user: toUserDto(user),
      workspaces: user.memberships.map((membership) => toWorkspaceSummaryDto(membership)),
    };
  }

  assertNotCommon(password: string): void {
    if (this.passwords.isCommon(password)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'The request is invalid.',
        HttpStatus.BAD_REQUEST,
        { issues: [{ path: 'password', message: 'This password is too common. Choose another.' }] },
      );
    }
  }

  private async session(user: UserRecord, refresh: IssuedRefreshToken): Promise<SessionResult> {
    const accessToken = await this.accessTokens.sign({ id: user.id, sessionId: refresh.familyId });
    return { body: { user: toUserDto(user), accessToken }, refresh };
  }

  private async sendVerificationEmail(user: UserRecord, token: string): Promise<void> {
    await this.mail.send(
      verificationEmail(user.email, user.name, this.mail.appUrl('/verify-email', { token })),
    );
  }
}
