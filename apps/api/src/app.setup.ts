import { type INestApplication } from '@nestjs/common';
import { API_PREFIX } from '@flowforge/shared-types';
import { type Env } from '@flowforge/server-common';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';

/** Applies settings shared by the running server and integration tests. */
export function configureApp(app: INestApplication, env: Env): void {
  app.setGlobalPrefix(API_PREFIX, { exclude: ['health/live', 'health/ready'] });
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: [env.APP_URL], credentials: true });
  app.enableShutdownHooks();
}
