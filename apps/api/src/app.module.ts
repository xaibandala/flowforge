import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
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
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}
