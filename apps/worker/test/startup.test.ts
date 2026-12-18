import { Test } from '@nestjs/testing';
import { parseEnv } from '@flowforge/server-common';
import { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import { ExecutionProcessor } from '../src/executions/execution.processor.js';
import { EXECUTIONS_QUEUE } from '../src/executions/queue.provider.js';
import { ReconciliationService } from '../src/executions/reconciliation.service.js';
import { ENV } from '../src/infrastructure.module.js';
import { TRIGGERS_QUEUE } from '../src/schedules/queue.provider.js';
import { ScheduleProcessor } from '../src/schedules/schedule.processor.js';
import { CredentialTestProcessor } from '../src/credentials/credential-test.processor.js';
import { StartupService, WorkerStartupError } from '../src/startup.service.js';
import { WorkerModule } from '../src/worker.module.js';

const env = parseEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'fatal',
  APP_URL: 'http://localhost:5173',
  DATABASE_URL: 'mysql://test:test@localhost:3306/test',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
});

async function createContext(ping: () => Promise<string>) {
  const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
    .overrideProvider(ENV)
    .useValue(env)
    .overrideProvider(Redis)
    .useValue({ ping, quit: async () => 'OK' })
    // Queue consumers are covered by the integration tests; here only startup is checked.
    .overrideProvider(ExecutionProcessor)
    .useValue({})
    .overrideProvider(ReconciliationService)
    .useValue({})
    .overrideProvider(EXECUTIONS_QUEUE)
    .useValue({ close: async () => undefined })
    .overrideProvider(ScheduleProcessor)
    .useValue({})
    .overrideProvider(CredentialTestProcessor)
    .useValue({})
    .overrideProvider(TRIGGERS_QUEUE)
    .useValue({ close: async () => undefined })
    .compile();
  return moduleRef;
}

describe('worker startup', () => {
  it('boots when Redis answers', async () => {
    const moduleRef = await createContext(async () => 'PONG');
    await expect(moduleRef.init()).resolves.toBeDefined();
    await moduleRef.close();
  });

  it('fails startup when Redis is unreachable', async () => {
    const moduleRef = await createContext(async () => {
      throw new Error('connection refused');
    });
    await expect(moduleRef.init()).rejects.toThrow('connection refused');
    await moduleRef.close();
  });

  it('gives up when Redis does not answer in time', async () => {
    const moduleRef = await createContext(() => new Promise(() => undefined));
    const startup = moduleRef.get(StartupService);
    await expect(startup.waitForRedis(50)).rejects.toBeInstanceOf(WorkerStartupError);
  });
});
