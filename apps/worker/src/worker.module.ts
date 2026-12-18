import { Module } from '@nestjs/common';
import { type Env, createLoggerOptions } from '@flowforge/server-common';
import { LoggerModule } from 'nestjs-pino';
import { ENV, InfrastructureModule } from './infrastructure.module.js';
import { ExecutionsModule } from './executions/executions.module.js';
import { SchedulesModule } from './schedules/schedules.module.js';
import { StartupService } from './startup.service.js';

@Module({
  imports: [
    InfrastructureModule,
    ExecutionsModule,
    SchedulesModule,
    LoggerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({ pinoHttp: createLoggerOptions('worker', env.LOG_LEVEL) }),
    }),
  ],
  providers: [StartupService],
})
export class WorkerModule {}
