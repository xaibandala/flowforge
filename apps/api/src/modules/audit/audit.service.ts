import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaClient, type Prisma } from '@flowforge/database';
import type { RequestContext } from '../../common/http/request-context.js';

export interface AuditEntry {
  /** Dotted action name, e.g. `auth.login` or `member.role_changed`. */
  action: string;
  actorUserId?: string | null;
  workspaceId?: string | null;
  targetType?: string;
  targetId?: string;
  /** Extra context. Must never contain secrets. */
  metadata?: Prisma.InputJsonValue;
  context?: RequestContext;
}

/** Writes append-only audit records for security-relevant actions (docs/database/schema.md §9). */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@Inject(PrismaClient) private readonly prisma: PrismaClient) {}

  /**
   * Records an entry. Pass a transaction client to make the record part of the same
   * transaction as the change it describes.
   */
  async record(entry: AuditEntry, db: Prisma.TransactionClient = this.prisma): Promise<void> {
    try {
      await db.auditLog.create({
        data: {
          action: entry.action,
          actorUserId: entry.actorUserId ?? null,
          workspaceId: entry.workspaceId ?? null,
          targetType: entry.targetType ?? null,
          targetId: entry.targetId ?? null,
          metadata: entry.metadata,
          ipAddress: entry.context?.ipAddress ?? null,
          userAgent: entry.context?.userAgent ?? null,
        },
      });
    } catch (error) {
      // Inside a transaction the error must propagate so the whole change rolls back.
      if (db !== this.prisma) throw error;
      this.logger.error({ err: error, action: entry.action }, 'Failed to write audit log');
    }
  }
}
