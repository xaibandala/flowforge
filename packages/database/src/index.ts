import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from './generated/prisma/client.js';

export { PrismaClient };
export * from './generated/prisma/client.js';

/**
 * Creates a Prisma client for MySQL. Prisma 7 talks to the database through a
 * driver adapter; the MariaDB driver is the one Prisma supports for MySQL.
 */
export function createPrismaClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaMariaDb(toDriverUrl(databaseUrl)) });
}

/**
 * MySQL 8 authenticates with `caching_sha2_password`. Without TLS, the MariaDB driver
 * must be allowed to fetch the server's RSA public key, or every connection fails.
 * The option is added here so DATABASE_URL stays a plain URL that Prisma Migrate also accepts.
 * Production should connect over TLS, where the key exchange is protected.
 */
export function toDriverUrl(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  if (!url.searchParams.has('allowPublicKeyRetrieval')) {
    url.searchParams.set('allowPublicKeyRetrieval', 'true');
  }
  return url.toString();
}

/** Returns true when the database answers a trivial query. Used by readiness checks. */
export async function pingDatabase(client: PrismaClient): Promise<boolean> {
  try {
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

/** Rolling window of the DEMO_MODE execution quota (R19). */
export const QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * True when the workspace has started `limit` executions in the last 24 hours. Uses the
 * `(workspace_id, created_at)` index. Not exact under concurrent starts, which is fine for a
 * demo quota.
 */
export async function executionQuotaReached(
  client: Pick<PrismaClient, 'execution'>,
  workspaceId: string,
  limit: number,
  now: Date = new Date(),
): Promise<boolean> {
  const count = await client.execution.count({
    where: { workspaceId, createdAt: { gte: new Date(now.getTime() - QUOTA_WINDOW_MS) } },
  });
  return count >= limit;
}
