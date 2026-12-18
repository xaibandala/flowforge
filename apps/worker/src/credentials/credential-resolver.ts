import { PrismaClient } from '@flowforge/database';
import { type CredentialResolver, NodeError } from '@flowforge/node-sdk';
import { secretFields } from '@flowforge/nodes';
import { decryptParts, type Keyring } from '@flowforge/server-common';
import type { SecretRedactor } from './redactor.js';

/** Values a secret may appear as once a node has used it (e.g. inside a Basic auth header). */
export function secretForms(type: string, data: Record<string, string>): string[] {
  const values = secretFields(type)
    .map((field) => data[field])
    .filter((value): value is string => !!value);
  const forms = new Set<string>();
  for (const value of values) {
    forms.add(value);
    forms.add(encodeURIComponent(value));
    forms.add(JSON.stringify(value).slice(1, -1));
  }
  if (type === 'httpBasic' && data['password'])
    forms.add(Buffer.from(`${data['username'] ?? ''}:${data['password']}`).toString('base64'));
  return [...forms];
}

/**
 * Worker side of `CredentialResolver` (Phase 12). Loads a bound credential only from the
 * execution's own workspace, decrypts it in memory, registers its secrets for redaction, and
 * records when it was last used. Decrypted values never reach the database, Redis or logs.
 */
export class CredentialResolverFactory {
  private readonly workspaces = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly keys: Keyring,
    private readonly redactor: SecretRedactor,
  ) {}

  create = (bindings: Record<string, string>, executionId: string): CredentialResolver => ({
    get: async (slot) => {
      const credentialId = bindings[slot];
      if (!credentialId) return null;
      const workspaceId = await this.workspaceOf(executionId);
      const credential = await this.prisma.credential.findFirst({
        where: { id: credentialId, workspaceId },
      });
      if (!credential)
        throw new NodeError(
          'CREDENTIAL_NOT_FOUND',
          `The credential for "${slot}" no longer exists. Choose another one.`,
        );
      let data: Record<string, string>;
      try {
        data = JSON.parse(decryptParts(credential, this.keys)) as Record<string, string>;
      } catch {
        throw new NodeError(
          'CREDENTIAL_UNREADABLE',
          `The credential "${credential.name}" could not be decrypted. Check the encryption key.`,
        );
      }
      this.redactor.add(executionId, secretForms(credential.type, data));
      void this.prisma.credential
        .update({ where: { id: credential.id }, data: { lastUsedAt: new Date() } })
        .catch(() => undefined);
      return { type: credential.type, data };
    },
  });

  private async workspaceOf(executionId: string): Promise<string> {
    let workspaceId = this.workspaces.get(executionId);
    if (!workspaceId) {
      workspaceId = (
        await this.prisma.execution.findUniqueOrThrow({
          where: { id: executionId },
          select: { workspaceId: true },
        })
      ).workspaceId;
      if (this.workspaces.size > 10_000) this.workspaces.clear();
      this.workspaces.set(executionId, workspaceId);
    }
    return workspaceId;
  }
}
