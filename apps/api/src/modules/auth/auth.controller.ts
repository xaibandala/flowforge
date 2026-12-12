import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  type AuthResponse,
  type ForgotPasswordRequest,
  forgotPasswordRequestSchema,
  type LoginRequest,
  loginRequestSchema,
  type LogoutRequest,
  logoutRequestSchema,
  type MeResponse,
  type RefreshResponse,
  type RegisterRequest,
  registerRequestSchema,
  type ResetPasswordRequest,
  resetPasswordRequestSchema,
  type User,
  type VerifyEmailRequest,
  verifyEmailRequestSchema,
} from '@flowforge/shared-types';
import { type Env } from '@flowforge/server-common';
import type { Request, Response } from 'express';
import { type AuthUser, CurrentUser, Public } from '../../common/auth/auth-user.js';
import { Ctx, type RequestContext } from '../../common/http/request-context.js';
import { ApiZodBody } from '../../common/validation/api-zod-body.decorator.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { ENV } from '../../infrastructure/infrastructure.module.js';
import {
  assertTrustedOrigin,
  clearRefreshCookie,
  readRefreshCookie,
  setRefreshCookie,
} from './auth-cookie.js';
import { AuthService } from './auth.service.js';
import { invalidRefreshToken } from './refresh-token.service.js';

const FIFTEEN_MINUTES = 15 * 60_000;
const HOUR = 60 * 60_000;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Post('register')
  @Throttle({ default: { limit: 10, ttl: FIFTEEN_MINUTES } })
  @ApiOperation({ summary: 'A1: Create an account and a personal workspace' })
  @ApiZodBody(registerRequestSchema)
  async register(
    @Body(new ZodValidationPipe(registerRequestSchema)) body: RegisterRequest,
    @Ctx() context: RequestContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ data: AuthResponse }> {
    const { body: result, refresh } = await this.auth.register(body, context);
    setRefreshCookie(response, this.env, refresh.token, refresh.expiresAt);
    return { data: result };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: FIFTEEN_MINUTES } })
  @ApiOperation({ summary: 'A2: Log in' })
  @ApiZodBody(loginRequestSchema)
  async login(
    @Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest,
    @Ctx() context: RequestContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ data: AuthResponse }> {
    const { body: result, refresh } = await this.auth.login(body, context);
    setRefreshCookie(response, this.env, refresh.token, refresh.expiresAt);
    return { data: result };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'A3: Rotate the refresh cookie and get a new access token' })
  async refresh(
    @Req() request: Request,
    @Ctx() context: RequestContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ data: RefreshResponse }> {
    assertTrustedOrigin(request, this.env);
    try {
      const token = readRefreshCookie(request);
      if (!token) throw invalidRefreshToken();
      const { accessToken, refresh } = await this.auth.refresh(token, context);
      setRefreshCookie(response, this.env, refresh.token, refresh.expiresAt);
      return { data: { accessToken } };
    } catch (error) {
      // A cookie that no longer works is removed so the browser stops sending it.
      clearRefreshCookie(response, this.env);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'A4: End this session (or all sessions)' })
  @ApiZodBody(logoutRequestSchema)
  async logout(
    @Body(new ZodValidationPipe(logoutRequestSchema)) body: LogoutRequest,
    @Req() request: Request,
    @Ctx() context: RequestContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    assertTrustedOrigin(request, this.env);
    await this.auth.logout(readRefreshCookie(request), body.allDevices ?? false, context);
    clearRefreshCookie(response, this.env);
  }

  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: FIFTEEN_MINUTES } })
  @ApiOperation({ summary: 'A5: Confirm an email address with the emailed token' })
  @ApiZodBody(verifyEmailRequestSchema)
  async verifyEmail(
    @Body(new ZodValidationPipe(verifyEmailRequestSchema)) body: VerifyEmailRequest,
    @Ctx() context: RequestContext,
  ): Promise<{ data: { user: User } }> {
    return { data: { user: await this.auth.verifyEmail(body.token, context) } };
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'A6: Send a new verification email' })
  async resendVerification(@CurrentUser() user: AuthUser): Promise<void> {
    await this.auth.resendVerification(user.id);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 5, ttl: HOUR } })
  @ApiOperation({ summary: 'A7: Email a password reset link if the account exists' })
  @ApiZodBody(forgotPasswordRequestSchema)
  async forgotPassword(
    @Body(new ZodValidationPipe(forgotPasswordRequestSchema)) body: ForgotPasswordRequest,
    @Ctx() context: RequestContext,
  ): Promise<void> {
    await this.auth.forgotPassword(body.email, context);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 10, ttl: FIFTEEN_MINUTES } })
  @ApiOperation({ summary: 'A8: Set a new password with the emailed token' })
  @ApiZodBody(resetPasswordRequestSchema)
  async resetPassword(
    @Body(new ZodValidationPipe(resetPasswordRequestSchema)) body: ResetPasswordRequest,
    @Ctx() context: RequestContext,
  ): Promise<void> {
    await this.auth.resetPassword(body, context);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'A9: Current user and workspace memberships' })
  async me(@CurrentUser() user: AuthUser): Promise<{ data: MeResponse }> {
    return { data: await this.auth.me(user.id) };
  }
}
