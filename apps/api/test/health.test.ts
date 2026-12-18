import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@flowforge/database';
import { healthStatusSchema } from '@flowforge/shared-types';
import { parseEnv } from '@flowforge/server-common';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/infrastructure/infrastructure.module.js';
import { RealtimeGateway } from '../src/modules/realtime/realtime.gateway.js';

const env = parseEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'fatal',
  APP_URL: 'http://localhost:5173',
  DATABASE_URL: 'mysql://test:test@localhost:3306/test',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
});

/** Fake dependencies so these tests check API behavior without Docker. */
function fakes(options: { mysqlUp: boolean; redisUp: boolean }) {
  const prisma = {
    $queryRaw: async () => {
      if (!options.mysqlUp) throw new Error('connection refused');
      return [{ 1: 1 }];
    },
    $disconnect: async () => undefined,
  };
  const redis = {
    ping: async () => {
      if (!options.redisUp) throw new Error('connection refused');
      return 'PONG';
    },
    quit: async () => 'OK',
  };
  return { prisma, redis };
}

let app: INestApplication | undefined;

async function createApp(options: { mysqlUp: boolean; redisUp: boolean }) {
  const { prisma, redis } = fakes(options);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ENV)
    .useValue(env)
    .overrideProvider(PrismaClient)
    .useValue(prisma)
    .overrideProvider(Redis)
    .useValue(redis)
    // The Socket.IO gateway needs a real Redis; covered by realtime.integration.test.ts.
    .overrideProvider(RealtimeGateway)
    .useValue({ removeFromWorkspace: async () => undefined })
    .compile();
  app = moduleRef.createNestApplication();
  configureApp(app, env);
  await app.init();
  return app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('GET /health/live', () => {
  it('returns 200', async () => {
    const server = (await createApp({ mysqlUp: true, redisUp: true })).getHttpServer();
    await request(server).get('/health/live').expect(200, { status: 'ok' });
  });
});

describe('GET /health/ready', () => {
  it('returns 200 when MySQL and Redis are up', async () => {
    const server = (await createApp({ mysqlUp: true, redisUp: true })).getHttpServer();
    const response = await request(server).get('/health/ready').expect(200);
    expect(healthStatusSchema.parse(response.body)).toEqual({
      status: 'ok',
      service: 'api',
      checks: { mysql: 'up', redis: 'up' },
    });
  });

  it.each([
    { mysqlUp: false, redisUp: true, down: 'mysql' },
    { mysqlUp: true, redisUp: false, down: 'redis' },
  ])('returns 503 when $down is down', async ({ mysqlUp, redisUp, down }) => {
    const server = (await createApp({ mysqlUp, redisUp })).getHttpServer();
    const response = await request(server).get('/health/ready').expect(503);
    expect(response.body.status).toBe('error');
    expect(response.body.checks[down]).toBe('down');
  });
});

describe('request handling', () => {
  it('returns the documented error body for unknown routes, with a request ID', async () => {
    const server = (await createApp({ mysqlUp: true, redisUp: true })).getHttpServer();
    const response = await request(server).get('/api/v1/does-not-exist').expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  });

  it('reuses a safe incoming request ID', async () => {
    const server = (await createApp({ mysqlUp: true, redisUp: true })).getHttpServer();
    const response = await request(server).get('/health/live').set('X-Request-Id', 'abc-123');
    expect(response.headers['x-request-id']).toBe('abc-123');
  });

  it('sets security headers', async () => {
    const server = (await createApp({ mysqlUp: true, redisUp: true })).getHttpServer();
    const response = await request(server).get('/health/live');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
});
