/**
 * `pnpm reencrypt`: re-encrypts stored secrets with the current key version.
 * See docs/security/security.md, "Rotating the encryption key".
 */
import { createPrismaClient } from '@flowforge/database';
import { keyring, loadEnv } from '@flowforge/server-common';
import { reencryptAll } from './maintenance/reencrypt.js';

const env = loadEnv();
const ring = keyring(env);
const prisma = createPrismaClient(env.DATABASE_URL);
try {
  const result = await reencryptAll(prisma, ring);
  console.log(
    `Re-encrypted ${result.credentials} credential(s) and ${result.webhookSecrets} webhook secret(s) with key version ${ring.current}.`,
  );
} catch (error) {
  console.error(`Re-encryption stopped: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
