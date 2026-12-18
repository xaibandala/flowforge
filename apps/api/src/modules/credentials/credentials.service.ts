import { HttpStatus, Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaClient, type Prisma } from '@flowforge/database';
import { getCredentialType } from '@flowforge/nodes';
import {
  CREDENTIAL_TEST_TIMEOUT_MS,
  type CredentialTestJob,
  type CredentialTestResult,
  decryptParts,
  encryptParts,
  type Env,
  type Keyring,
  keyring,
  QUEUE_NAMES,
} from '@flowforge/server-common';
import {
  type CreateCredentialRequest,
  type CredentialDto,
  type CredentialTestResponse,
  ErrorCode,
  type ListCredentialsQuery,
  type OffsetPage,
  type UpdateCredentialRequest,
  type WorkflowGraph,
} from '@flowforge/shared-types';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { AppException } from '../../common/errors/app-exception.js';
import { isUniqueViolation } from '../../common/errors/prisma-errors.js';
import type { RequestContext } from '../../common/http/request-context.js';
import type { WorkspaceMembership } from '../../common/workspaces/workspace-access.guard.js';
import { ENV } from '../../infrastructure/infrastructure.module.js';
import { AuditService } from '../audit/audit.service.js';

const include = { createdBy: { select: { id: true, name: true } } } as const;
type CredentialRow = Prisma.CredentialGetPayload<{ include: typeof include }>;

const notFound = () =>
  new AppException(ErrorCode.NOT_FOUND, 'Credential not found.', HttpStatus.NOT_FOUND);

/** True when a graph binds this credential to any node slot. */
export function graphUsesCredential(graph: unknown, credentialId: string): boolean {
  const nodes = (graph as Partial<WorkflowGraph> | null)?.nodes;
  return (
    Array.isArray(nodes) &&
    nodes.some((node) => Object.values(node?.credentials ?? {}).includes(credentialId))
  );
}

/**
 * C1–C6 (api spec §3.11, R7). Values are validated by the credential type, encrypted before
 * they reach Prisma, and never returned: responses carry names and "is set" flags only.
 */
@Injectable()
export class CredentialsService implements OnApplicationShutdown {
  private readonly logger = new Logger('Credentials');
  private readonly keys: Keyring;
  private tests?: {
    queue: Queue<CredentialTestJob, CredentialTestResult>;
    events: QueueEvents;
    connection: Redis;
  };

  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Redis) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.keys = keyring(env);
  }

  async list(member: WorkspaceMembership, query: ListCredentialsQuery) {
    const where: Prisma.CredentialWhereInput = {
      workspaceId: member.workspaceId,
      ...(query.type ? { type: query.type } : {}),
      ...(query.search ? { name: { contains: query.search } } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.credential.count({ where }),
      this.prisma.credential.findMany({
        where,
        include,
        orderBy: { name: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      data: rows.map((row) => this.dto(row)),
      meta: { page: query.page, pageSize: query.pageSize, total },
    } satisfies OffsetPage<CredentialDto>;
  }

  async get(member: WorkspaceMembership, id: string): Promise<CredentialDto> {
    const row = await this.find(member.workspaceId, id);
    const data = this.decrypt(row);
    const type = getCredentialType(row.type);
    return {
      ...this.dto(row),
      usedBy: await this.usedBy(member.workspaceId, id),
      fields: (type?.fields ?? []).map((field) => ({
        name: field.name,
        isSet: (data[field.name] ?? '') !== '',
      })),
    };
  }

  async create(
    member: WorkspaceMembership,
    body: CreateCredentialRequest,
    context: RequestContext,
  ): Promise<CredentialDto> {
    const data = this.validate(body.type, body.data);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.credential.create({
          data: {
            workspaceId: member.workspaceId,
            name: body.name,
            type: body.type,
            createdById: member.userId,
            ...encryptParts(JSON.stringify(data), this.keys),
          },
          include,
        });
        await this.audit.record(
          {
            action: 'credential.created',
            actorUserId: member.userId,
            workspaceId: member.workspaceId,
            targetType: 'credential',
            targetId: created.id,
            metadata: { type: body.type },
            context,
          },
          tx,
        );
        return created;
      });
      return this.dto(row);
    } catch (error) {
      throw this.nameTaken(error);
    }
  }

  async update(
    member: WorkspaceMembership,
    id: string,
    body: UpdateCredentialRequest,
    context: RequestContext,
  ): Promise<CredentialDto> {
    const row = await this.find(member.workspaceId, id);
    const changedFields = Object.keys(body.data ?? {});
    const encrypted = body.data
      ? encryptParts(
          JSON.stringify(this.validate(row.type, { ...this.decrypt(row), ...body.data })),
          this.keys,
        )
      : {};
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const result = await tx.credential.update({
          where: { id },
          data: { ...(body.name ? { name: body.name } : {}), ...encrypted },
          include,
        });
        await this.audit.record(
          {
            action: 'credential.updated',
            actorUserId: member.userId,
            workspaceId: member.workspaceId,
            targetType: 'credential',
            targetId: id,
            // Field names only, never values.
            metadata: { fields: changedFields, renamed: body.name !== undefined },
            context,
          },
          tx,
        );
        return result;
      });
      return this.dto(updated);
    } catch (error) {
      throw this.nameTaken(error);
    }
  }

  async remove(member: WorkspaceMembership, id: string, context: RequestContext): Promise<void> {
    const row = await this.find(member.workspaceId, id);
    const workflows = await this.usedBy(member.workspaceId, id);
    if (workflows.length)
      throw new AppException(
        ErrorCode.CREDENTIAL_IN_USE,
        'Remove this credential from the workflows that use it first.',
        HttpStatus.CONFLICT,
        { workflows },
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.credential.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'credential.deleted',
          actorUserId: member.userId,
          workspaceId: member.workspaceId,
          targetType: 'credential',
          targetId: id,
          metadata: { type: row.type, name: row.name },
          context,
        },
        tx,
      );
    });
  }

  /** C6: SMTP is checked by the worker; other types are checked when a node uses them. */
  async test(member: WorkspaceMembership, id: string): Promise<CredentialTestResponse> {
    const row = await this.find(member.workspaceId, id);
    if (!getCredentialType(row.type)?.testable)
      return {
        ok: false,
        testable: false,
        message: 'This credential type cannot be tested here; it is checked when a node uses it.',
      };
    const { queue, events } = await this.testQueue();
    const job = await queue.add(
      'test',
      { credentialId: id, workspaceId: member.workspaceId },
      { attempts: 1, removeOnComplete: { age: 60 }, removeOnFail: { age: 60 } },
    );
    try {
      const result = await job.waitUntilFinished(events, CREDENTIAL_TEST_TIMEOUT_MS);
      return { ...result, testable: true };
    } catch (error) {
      this.logger.warn(
        { credentialId: id, error: (error as Error).message },
        'Credential test failed',
      );
      await job.remove().catch(() => undefined);
      return {
        ok: false,
        testable: true,
        message: 'The test did not finish within 10 seconds. Check that the worker is running.',
      };
    }
  }

  /** Workflows whose draft or published graph binds the credential (schema doc §7.1). */
  async usedBy(workspaceId: string, credentialId: string) {
    const workflows = await this.prisma.workflow.findMany({
      where: { workspaceId },
      select: {
        id: true,
        name: true,
        draftGraph: true,
        publishedVersion: { select: { graph: true } },
      },
    });
    return workflows
      .filter(
        (workflow) =>
          graphUsesCredential(workflow.draftGraph, credentialId) ||
          graphUsesCredential(workflow.publishedVersion?.graph, credentialId),
      )
      .map((workflow) => ({ workflowId: workflow.id, name: workflow.name }));
  }

  /** ID → type of the workspace's credentials, for publish-time slot checks. */
  async typesOf(workspaceId: string): Promise<Map<string, string>> {
    const rows = await this.prisma.credential.findMany({
      where: { workspaceId },
      select: { id: true, type: true },
    });
    return new Map(rows.map((row) => [row.id, row.type]));
  }

  private validate(type: string, data: Record<string, unknown>): Record<string, string> {
    const definition = getCredentialType(type);
    if (!definition)
      throw new AppException(
        ErrorCode.UNKNOWN_CREDENTIAL_TYPE,
        `Unknown credential type "${type}".`,
        HttpStatus.BAD_REQUEST,
      );
    const known = new Set(definition.fields.map((field) => field.name));
    const parsed = definition.schema.safeParse(
      Object.fromEntries(Object.entries(data).filter(([name]) => known.has(name))),
    );
    if (!parsed.success)
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Some credential fields are invalid.',
        HttpStatus.BAD_REQUEST,
        {
          // Paths and messages only; Zod issues can quote the input.
          issues: parsed.error.issues.map((issue) => ({
            path: ['data', ...issue.path.map(String)].join('.'),
            message: issue.message,
          })),
        },
      );
    return parsed.data;
  }

  private decrypt(row: CredentialRow): Record<string, string> {
    try {
      return JSON.parse(decryptParts(row, this.keys)) as Record<string, string>;
    } catch {
      throw new AppException(
        ErrorCode.INTERNAL_ERROR,
        'This credential cannot be decrypted with the configured keys.',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  private async find(workspaceId: string, id: string): Promise<CredentialRow> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
    const row = await this.prisma.credential.findFirst({ where: { id, workspaceId }, include });
    if (!row) throw notFound();
    return row;
  }

  private nameTaken(error: unknown): unknown {
    return isUniqueViolation(error)
      ? new AppException(
          ErrorCode.CREDENTIAL_NAME_TAKEN,
          'A credential with this name already exists in the workspace.',
          HttpStatus.CONFLICT,
        )
      : error;
  }

  private dto(row: CredentialRow): CredentialDto {
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      createdBy: row.createdBy,
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async testQueue() {
    if (!this.tests) {
      const options = { connection: this.redis, prefix: this.env.QUEUE_PREFIX };
      // QueueEvents blocks on its connection, so it gets its own.
      const connection = this.redis.duplicate();
      const events = new QueueEvents(QUEUE_NAMES.credentialTests, {
        connection,
        prefix: this.env.QUEUE_PREFIX,
      });
      await events.waitUntilReady();
      this.tests = { queue: new Queue(QUEUE_NAMES.credentialTests, options), events, connection };
    }
    return this.tests;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.tests?.events.close();
    await this.tests?.queue.close();
    await this.tests?.connection.quit().catch(() => undefined);
  }
}
