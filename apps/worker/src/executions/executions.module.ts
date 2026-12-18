import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaClient } from '@flowforge/database';
import { createBuiltInRegistry } from '@flowforge/nodes/executors';
import type { Mailer, SafeHttpClient } from '@flowforge/node-sdk';
import { type Env, keyring, realtimeKey } from '@flowforge/server-common';
import { WorkflowEngine } from '@flowforge/workflow-core';
import { Emitter } from '@socket.io/redis-emitter';
import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { NodeSafeHttpClient } from '../adapters/safe-http/index.js';
import { ENV } from '../infrastructure.module.js';
import { CredentialResolverFactory } from '../credentials/credential-resolver.js';
import { SecretRedactor } from '../credentials/redactor.js';
import { SmtpMailer } from '../credentials/smtp-mailer.js';
import { MAILER } from '../credentials/tokens.js';
import { CredentialTestProcessor } from '../credentials/credential-test.processor.js';
import { RetentionService } from '../maintenance/retention.service.js';
import { QueueResumeScheduler, systemClock, WorkerEventPublisher } from './adapters.js';
import {
  DEFAULT_TIMINGS,
  ExecutionProcessor,
  WORKER_TIMINGS,
  WORKFLOW_ENGINE,
} from './execution.processor.js';
import { PrismaExecutionStore } from './prisma-execution-store.js';
import { EXECUTIONS_QUEUE, executionsQueueProvider } from './queue.provider.js';
import { ReconciliationService } from './reconciliation.service.js';

/** HTTP client given to nodes; tests replace it to reach a local server. */
export const SAFE_HTTP_CLIENT = Symbol('SAFE_HTTP_CLIENT');
export { MAILER } from '../credentials/tokens.js';

@Module({
  providers: [
    executionsQueueProvider,
    { provide: WORKER_TIMINGS, useValue: DEFAULT_TIMINGS },
    {
      provide: SAFE_HTTP_CLIENT,
      inject: [ENV],
      useFactory: (env: Env) =>
        new NodeSafeHttpClient(env.DEMO_MODE ? { allowedHosts: env.DEMO_HTTP_ALLOWLIST } : {}),
    },
    {
      provide: MAILER,
      inject: [ENV],
      useFactory: (env: Env) =>
        new SmtpMailer({
          allowPrivate: env.CREDENTIAL_SMTP_ALLOW_PRIVATE,
          ...(env.DEMO_MODE
            ? {
                sandbox: env.DEMO_SMTP_HOST
                  ? { host: env.DEMO_SMTP_HOST, port: env.DEMO_SMTP_PORT ?? 1025, secure: false }
                  : { host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE },
              }
            : {}),
        }),
    },
    { provide: SecretRedactor, useFactory: () => new SecretRedactor() },
    {
      provide: WORKFLOW_ENGINE,
      inject: [
        PrismaClient,
        Redis,
        EXECUTIONS_QUEUE,
        SAFE_HTTP_CLIENT,
        ENV,
        MAILER,
        SecretRedactor,
      ],
      useFactory: (
        prisma: PrismaClient,
        redis: Redis,
        queue: Queue,
        http: SafeHttpClient,
        env: Env,
        mailer: Mailer,
        redactor: SecretRedactor,
      ) =>
        new WorkflowEngine({
          store: new PrismaExecutionStore(prisma, redactor),
          events: new WorkerEventPublisher(
            prisma,
            new Emitter(redis, { key: realtimeKey(env.QUEUE_PREFIX) }),
            redactor,
          ),
          credentials: new CredentialResolverFactory(prisma, keyring(env), redactor).create,
          mailer,
          registry: createBuiltInRegistry(),
          clock: systemClock,
          scheduler: new QueueResumeScheduler(queue),
          http,
        }),
    },
    ExecutionProcessor,
    ReconciliationService,
    CredentialTestProcessor,
    RetentionService,
  ],
  exports: [ExecutionProcessor, ReconciliationService, EXECUTIONS_QUEUE, WORKER_TIMINGS, MAILER],
})
export class ExecutionsModule implements OnApplicationShutdown {
  constructor(@Inject(EXECUTIONS_QUEUE) private readonly queue: Queue) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
