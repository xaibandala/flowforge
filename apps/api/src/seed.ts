/**
 * `pnpm db:seed`: a demo account with sample workflows (R19, Phase 14). Safe to run again:
 * the account and workflows are created only when missing. Unless SEED_DEMO_DATA=false, it also
 * adds dummy teammates, tags, credentials, workflows and 30 days of run history (seed/demo-data.ts). Refused in production unless
 * DEMO_MODE is on.
 */
import { createPrismaClient, type Prisma } from '@flowforge/database';
import { keyring, loadEnv } from '@flowforge/server-common';
import { PasswordService } from './modules/auth/password.service.js';
import { createWorkspaceWithOwner } from './modules/workspaces/workspace-factory.js';
import { seedDemoData } from './seed/demo-data.js';
import { SAMPLE_WORKFLOWS } from './seed/sample-workflows.js';

const env = loadEnv();
if (env.NODE_ENV === 'production' && !env.DEMO_MODE) {
  console.error('Seeding is refused in production unless DEMO_MODE=true.');
  process.exit(1);
}
const email = process.env['SEED_EMAIL'] ?? 'demo@flowforge.local';
const password = process.env['SEED_PASSWORD'] ?? 'flowforge demo 2026';

const prisma = createPrismaClient(env.DATABASE_URL);
try {
  let user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    const passwordHash = await new PasswordService().hash(password);
    user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { email, name: 'Demo User', passwordHash, emailVerifiedAt: new Date() },
      });
      await createWorkspaceWithOwner(tx, {
        name: 'Demo workspace',
        ownerId: created.id,
        isPersonal: true,
      });
      return created;
    });
    console.log(`Created ${email} with password "${password}".`);
  } else console.log(`${email} already exists; its password is unchanged.`);

  const workspace = await prisma.workspace.findFirstOrThrow({
    where: { isPersonal: true, members: { some: { userId: user.id, role: 'OWNER' } } },
  });
  for (const sample of SAMPLE_WORKFLOWS) {
    const exists = await prisma.workflow.findFirst({
      where: { workspaceId: workspace.id, name: sample.name },
    });
    if (exists) continue;
    await prisma.workflow.create({
      data: {
        workspaceId: workspace.id,
        name: sample.name,
        description: sample.description,
        draftGraph: sample.graph as unknown as Prisma.InputJsonValue,
        createdById: user.id,
        updatedById: user.id,
      },
    });
    console.log(`Added the draft "${sample.name}".`);
  }

  if (process.env['SEED_DEMO_DATA'] !== 'false') {
    const added = await seedDemoData(prisma, {
      workspaceId: workspace.id,
      ownerId: user.id,
      // Teammates sign in with the same password as the seeded account.
      passwordHash: await new PasswordService().hash(password),
      keys: keyring(env),
    });
    if (!added) console.log('Dummy data is already there; nothing added.');
  }
} catch (error) {
  console.error(`Seeding stopped: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
