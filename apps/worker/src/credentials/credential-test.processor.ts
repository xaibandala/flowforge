import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PrismaClient } from '@flowforge/database';
import {
  type CredentialTestJob,
  type CredentialTestResult,
  decryptParts,
  type Env,
  keyring,
  QUEUE_NAMES,
} from '@flowforge/server-common';
import { type Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { ENV } from '../infrastructure.module.js';
import { MAILER } from './tokens.js';
import type { SmtpMailer } from './smtp-mailer.js';

/**
 * C6: checks a credential where secrets may be used, in the worker (api spec §3.11). Only the
 * result `{ ok, message }` goes back through Redis; the decrypted values never do.
 */
@Injectable()
export class CredentialTestProcessor implements OnApplicationBootstrap, OnApplicationShutdown {
  private worker?: Worker;

  constructor(
    @Inject(Redis) private readonly redis: Redis,
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(MAILER) private readonly mailer: Pick<SmtpMailer, 'verify'>,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    this.worker = new Worker<CredentialTestJob, CredentialTestResult>(
      QUEUE_NAMES.credentialTests,
      (job) => this.test(job),
      { connection: this.redis, prefix: this.env.QUEUE_PREFIX, concurrency: 5 },
    );
  }

  async test(job: Pick<Job<CredentialTestJob>, 'data'>): Promise<CredentialTestResult> {
    const credential = await this.prisma.credential.findFirst({
      where: { id: job.data.credentialId, workspaceId: job.data.workspaceId },
    });
    if (!credential) return { ok: false, message: 'The credential no longer exists.' };
    if (credential.type !== 'smtp')
      return { ok: false, message: 'This credential type cannot be tested.' };
    let data: Record<string, string>;
    try {
      data = JSON.parse(decryptParts(credential, keyring(this.env))) as Record<string, string>;
    } catch {
      return { ok: false, message: 'The credential could not be decrypted.' };
    }
    return this.mailer.verify(data);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
  }
}
