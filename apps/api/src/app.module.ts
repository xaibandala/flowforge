import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './modules/auth/auth.module.js';
import { WorkspacesModule } from './modules/workspaces/workspaces.module.js';
import { CredentialsModule } from './modules/credentials/credentials.module.js';
import { WorkflowsModule } from './modules/workflows/workflows.module.js';
import { ExecutionsModule } from './modules/executions/executions.module.js';
import { JwtAuthGuard } from './common/auth/jwt-auth.guard.js';
import { WorkspaceAccessGuard } from './common/workspaces/workspace-access.guard.js';
import { UserThrottlerGuard } from './common/throttling/user-throttler.guard.js';
import { RedisThrottlerStorage } from './common/throttling/redis-throttler.storage.js';
import { type Env, createLoggerOptions } from '@flowforge/server-common';
import { LoggerModule } from 'nestjs-pino';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { ENV, InfrastructureModule } from './infrastructure/infrastructure.module.js';
import { HealthModule } from './modules/health/health.module.js';

const REQUEST_ID_HEADER = 'x-request-id';
const VALID_REQUEST_ID = /^[\w-]{1,64}$/;

@Module({
  imports: [
    InfrastructureModule,
    AuthModule,
    WorkspacesModule,
    WorkflowsModule,
    CredentialsModule,
    ExecutionsModule,
    ThrottlerModule.forRootAsync({
      imports: [AuthModule],
      inject: [RedisThrottlerStorage],
      useFactory: (storage: RedisThrottlerStorage) => ({
        storage,
        throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
      }),
    }),
    LoggerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        pinoHttp: {
          ...createLoggerOptions('api', env.LOG_LEVEL),
          // Reuse a caller's request ID only when it is short and safe; otherwise create one.
          genReqId: (request, response) => {
            const incoming = request.headers[REQUEST_ID_HEADER];
            const id =
              typeof incoming === 'string' && VALID_REQUEST_ID.test(incoming)
                ? incoming
                : `req_${randomUUID()}`;
            response.setHeader('X-Request-Id', id);
            return id;
          },
          autoLogging: { ignore: (request) => request.url?.startsWith('/health') ?? false },
        },
      }),
    }),
    HealthModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Order matters: authenticate, then rate-limit per user, then check workspace access.
    { provide: APP_GUARD, useClass: UserThrottlerGuard },
    { provide: APP_GUARD, useClass: WorkspaceAccessGuard },
  ],
})
export class AppModule {}
