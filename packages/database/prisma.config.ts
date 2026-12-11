import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma does not load .env files itself. Use the repository root .env in development;
// in CI and production DATABASE_URL comes from the real environment.
const rootEnvFile = new URL('../../.env', import.meta.url);
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` does not need a database, so a missing URL must not break builds.
  // Commands that connect (migrate, studio) fail with Prisma's own error when it is empty.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
