import { Body, Controller, HttpCode, HttpStatus, Inject, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  type ChangePasswordRequest,
  changePasswordRequestSchema,
  ErrorCode,
  type UpdateProfileRequest,
  updateProfileRequestSchema,
  type User,
} from '@flowforge/shared-types';
import { PrismaClient } from '@flowforge/database';
import { type AuthUser, CurrentUser } from '../../common/auth/auth-user.js';
import { AppException } from '../../common/errors/app-exception.js';
import { Ctx, type RequestContext } from '../../common/http/request-context.js';
import { ApiZodBody } from '../../common/validation/api-zod-body.decorator.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthService } from '../auth/auth.service.js';
import { PasswordService } from '../auth/password.service.js';
import { RefreshTokenService } from '../auth/refresh-token.service.js';
import { toUserDto } from '../auth/user.mapper.js';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users/me')
export class UsersController {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(RefreshTokenService) private readonly refreshTokens: RefreshTokenService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Patch()
  @ApiOperation({ summary: 'U1: Update profile' })
  @ApiZodBody(updateProfileRequestSchema)
  async updateProfile(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(updateProfileRequestSchema)) body: UpdateProfileRequest,
  ): Promise<{ data: User }> {
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { ...(body.name === undefined ? {} : { name: body.name }) },
    });
    return { data: toUserDto(updated) };
  }

  @Post('change-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  @ApiOperation({ summary: 'U2: Change password; ends all other sessions' })
  @ApiZodBody(changePasswordRequestSchema)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(changePasswordRequestSchema)) body: ChangePasswordRequest,
    @Ctx() context: RequestContext,
  ): Promise<void> {
    const record = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!(await this.passwords.verify(record.passwordHash, body.currentPassword))) {
      throw new AppException(
        ErrorCode.INVALID_CURRENT_PASSWORD,
        'The current password is incorrect.',
        HttpStatus.BAD_REQUEST,
      );
    }
    this.auth.assertNotCommon(body.newPassword);
    const passwordHash = await this.passwords.hash(body.newPassword);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await this.refreshTokens.revokeAllForUser(user.id, user.sessionId, tx);
      await this.audit.record(
        { action: 'auth.password_changed', actorUserId: user.id, context },
        tx,
      );
    });
  }
}
