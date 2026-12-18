import { Module } from '@nestjs/common';
import { Redis } from 'ioredis';
import { AuditService } from '../audit/audit.service.js';
import { MailService } from '../mail/mail.service.js';
import { UsersController } from '../users/users.controller.js';
import { RateLimiter } from '../../common/throttling/rate-limiter.js';
import { RedisThrottlerStorage } from '../../common/throttling/redis-throttler.storage.js';
import { AccessTokenService } from './access-token.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { LoginLockout } from './login-lockout.service.js';
import { PasswordService } from './password.service.js';
import { RefreshTokenService } from './refresh-token.service.js';
import { UserTokenService } from './user-token.service.js';

@Module({
  controllers: [AuthController, UsersController],
  providers: [
    AccessTokenService,
    AuthService,
    PasswordService,
    RefreshTokenService,
    UserTokenService,
    MailService,
    AuditService,
    RateLimiter,
    LoginLockout,
    {
      provide: RedisThrottlerStorage,
      inject: [Redis],
      useFactory: (redis: Redis) => new RedisThrottlerStorage(redis),
    },
  ],
  exports: [AccessTokenService, MailService, AuditService, RedisThrottlerStorage, RateLimiter],
})
export class AuthModule {}
