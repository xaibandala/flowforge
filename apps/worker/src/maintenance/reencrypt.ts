import type { PrismaClient } from '@flowforge/database';
import {
  decryptParts,
  decryptSecret,
  encryptParts,
  encryptSecret,
  type Keyring,
  secretKeyVersion,
} from '@flowforge/server-common';

export interface ReencryptResult {
  credentials: number;
  webhookSecrets: number;
}

const BATCH = 200;

/**
 * Key rotation (R7): rewrites every stored secret not yet encrypted with the current key
 * version. Each row is updated only if it still holds the value that was read, so running
 * it alongside the app (or twice) is safe. Afterwards the old key can be removed.
 */
export async function reencryptAll(prisma: PrismaClient, ring: Keyring): Promise<ReencryptResult> {
  const result: ReencryptResult = { credentials: 0, webhookSecrets: 0 };

  for (;;) {
    const rows = await prisma.credential.findMany({
      where: { keyVersion: { not: ring.current } },
      take: BATCH,
    });
    if (!rows.length) break;
    for (const row of rows) {
      const updated = await prisma.credential.updateMany({
        where: { id: row.id, keyVersion: row.keyVersion, ciphertext: row.ciphertext },
        data: encryptParts(decryptParts(row, ring), ring),
      });
      result.credentials += updated.count;
    }
  }

  let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.webhookEndpoint.findMany({
      select: { id: true, signingSecretEncrypted: true },
      orderBy: { id: 'asc' },
      take: BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!rows.length) break;
    cursor = rows.at(-1)!.id;
    for (const row of rows) {
      if (secretKeyVersion(row.signingSecretEncrypted) === ring.current) continue;
      const updated = await prisma.webhookEndpoint.updateMany({
        where: { id: row.id, signingSecretEncrypted: row.signingSecretEncrypted },
        data: {
          signingSecretEncrypted: encryptSecret(
            decryptSecret(row.signingSecretEncrypted, ring),
            ring,
          ),
        },
      });
      result.webhookSecrets += updated.count;
    }
  }
  return result;
}
