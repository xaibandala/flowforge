import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

if (existsSync('.env')) process.loadEnvFile('.env');
const databaseUrl = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL);
if (!process.env.TEST_DATABASE_URL) databaseUrl.pathname = '/flowforge_test';
if (!databaseUrl.pathname.endsWith('_test'))
  throw new Error('Integration tests require a database whose name ends in _test.');
const env = {
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'fatal',
  RUN_INTEGRATION: '1',
  DATABASE_URL: databaseUrl.toString(),
};
// --coverage: run every api and worker test (unit and integration) with the 80 % line gate.
const coverage = process.argv.includes('--coverage');
const suite = (files) => (coverage ? ['--coverage'] : files);
const pnpmEntry = process.env.npm_execpath;
if (!pnpmEntry) throw new Error('Run this script through pnpm test:integration.');
for (const args of [
  ['--filter', '@flowforge/database', 'deploy:migrations'],
  [
    '--filter',
    '@flowforge/api',
    'exec',
    'vitest',
    'run',
    // Suites share one database; run them one after another.
    '--no-file-parallelism',
    ...suite([
      'test/auth-workspaces.integration.test.ts',
      'test/executions.integration.test.ts',
      'test/webhooks.integration.test.ts',
      'test/schedules.integration.test.ts',
      'test/realtime.integration.test.ts',
      'test/credentials.integration.test.ts',
    ]),
  ],
  [
    '--filter',
    '@flowforge/worker',
    'exec',
    'vitest',
    'run',
    '--no-file-parallelism',
    ...suite([
      'test/executions.integration.test.ts',
      'test/schedules.integration.test.ts',
      'test/credentials.integration.test.ts',
      'test/maintenance.integration.test.ts',
    ]),
  ],
]) {
  const result = spawnSync(process.execPath, [pnpmEntry, ...args], { stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
