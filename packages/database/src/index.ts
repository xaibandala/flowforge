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
