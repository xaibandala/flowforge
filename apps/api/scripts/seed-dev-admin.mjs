import { createPrismaClient } from '@flowforge/database';
import { DEV_ADMIN_EMAIL } from '@flowforge/shared-types';
import { loadEnv } from '@flowforge/server-common';
import { hash } from '@node-rs/argon2';

const env = loadEnv();
const databaseUrl = new URL(env.DATABASE_URL);
if (
  env.NODE_ENV !== 'development' ||
  !['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname)
) {
  throw new Error('The admin seeder runs only in development against a local database.');
}

const prisma = createPrismaClient(env.DATABASE_URL);
try {
  const passwordHash = await hash('admin', {
    algorithm: 2, // Argon2id
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });
  await prisma.$transaction(async (db) => {
    const user = await db.user.upsert({
      where: { email: DEV_ADMIN_EMAIL },
      create: {
        email: DEV_ADMIN_EMAIL,
        name: 'Admin',
        passwordHash,
        emailVerifiedAt: new Date(),
      },
      update: { passwordHash, emailVerifiedAt: new Date() },
    });
    const personal = await db.workspaceMember.findFirst({
      where: { userId: user.id, role: 'OWNER', workspace: { isPersonal: true } },
      select: { id: true },
    });
    if (!personal) {
      await db.workspace.create({
        data: {
          name: 'Admin workspace',
          slug: 'admin-' + user.id.slice(0, 8),
          isPersonal: true,
          createdById: user.id,
          members: { create: { userId: user.id, role: 'OWNER' } },
        },
      });
    }
  });
  console.log('Local admin account ready. Sign in with admin / admin.');
} finally {
  await prisma.$disconnect();
}
