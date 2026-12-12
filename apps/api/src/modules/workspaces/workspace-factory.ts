import { randomBytes } from 'node:crypto';
import type { Prisma, Workspace } from '@flowforge/database';

/** Turns a name into a URL-safe slug: "Ada's Team!" → "adas-team". */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'workspace';
}

async function uniqueSlug(db: Prisma.TransactionClient, name: string): Promise<string> {
  const base = slugify(name);
  let candidate = base;
  for (let attempt = 0; attempt < 5; attempt++) {
    const taken = await db.workspace.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!taken) return candidate;
    candidate = `${base}-${randomBytes(3).toString('hex')}`;
  }
  return `${base}-${randomBytes(6).toString('hex')}`;
}

/**
 * Creates a workspace with its first member as Owner. Shared by registration
 * (personal workspace) and workspace creation. Must run inside a transaction.
 */
export async function createWorkspaceWithOwner(
  db: Prisma.TransactionClient,
  input: { name: string; ownerId: string; isPersonal: boolean },
): Promise<Workspace> {
  return db.workspace.create({
    data: {
      name: input.name,
      slug: await uniqueSlug(db, input.name),
      isPersonal: input.isPersonal,
      createdById: input.ownerId,
      members: { create: { userId: input.ownerId, role: 'OWNER' } },
    },
  });
}
