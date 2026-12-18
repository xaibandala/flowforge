import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaClient } from '@flowforge/database';
import type { Env } from '@flowforge/server-common';
import { ENV } from '../infrastructure.module.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 500;
/** Stops a run early so one night's job stays short; the next run continues. */
const MAX_BATCHES = 200;

export interface RetentionResult {
  executions: number;
  refreshTokens: number;
  userTokens: number;
}

/**
 * Nightly cleanup (R9): deletes finished executions older than EXECUTION_RETENTION_DAYS (their
 * node runs and logs go with them by cascade) and long-expired tokens. Deletes in batches of
 * 500 so no single statement locks many rows. Running executions are never touched.
 */
@Injectable()
export class RetentionService {
  private readonly logger = new Logger('Retention');

  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Pick<Env, 'EXECUTION_RETENTION_DAYS'>,
  ) {}

  async cleanup(now = new Date()): Promise<RetentionResult> {
    const result: RetentionResult = { executions: 0, refreshTokens: 0, userTokens: 0 };
    const days = this.env.EXECUTION_RETENTION_DAYS;
    if (days > 0) {
      const cutoff = new Date(now.getTime() - days * DAY_MS);
      for (let batch = 0; batch < MAX_BATCHES; batch++) {
        const rows = await this.prisma.execution.findMany({
          where: { status: { in: ['SUCCESS', 'FAILED', 'CANCELLED'] }, createdAt: { lt: cutoff } },
          select: { id: true },
          take: BATCH,
        });
        if (!rows.length) break;
        const deleted = await this.prisma.execution.deleteMany({
          where: { id: { in: rows.map((row) => row.id) } },
        });
        result.executions += deleted.count;
      }
    }

    // Expired a day ago or more: no longer usable, and reuse detection only needs live families.
    const expired = { expiresAt: { lt: new Date(now.getTime() - DAY_MS) } };
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const rows = await this.prisma.refreshToken.findMany({
        where: expired,
        select: { id: true },
        take: BATCH,
      });
      if (!rows.length) break;
      result.refreshTokens += (
        await this.prisma.refreshToken.deleteMany({
          where: { id: { in: rows.map((row) => row.id) } },
        })
      ).count;
    }
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const rows = await this.prisma.userToken.findMany({
        where: expired,
        select: { id: true },
        take: BATCH,
      });
      if (!rows.length) break;
      result.userTokens += (
        await this.prisma.userToken.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } })
      ).count;
    }

    if (result.executions || result.refreshTokens || result.userTokens)
      this.logger.log(result, 'Deleted old data');
    return result;
  }
}
