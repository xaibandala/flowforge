import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type Prisma, PrismaClient } from '@flowforge/database';
import { SENSITIVE_HEADERS } from '@flowforge/nodes/executors';
import { EXECUTION_PRIORITY } from '@flowforge/server-common';
import { ErrorCode } from '@flowforge/shared-types';
import { AppException } from '../../common/errors/app-exception.js';
import { isUniqueViolation } from '../../common/errors/prisma-errors.js';
import { RateLimiter } from '../../common/throttling/rate-limiter.js';
import { ExecutionsService } from '../executions/executions.service.js';
import { WebhookEndpointsService } from './webhook-endpoints.service.js';
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyWebhookSignature } from './webhook-signature.js';

/** Requests per endpoint per minute (R13). */
export const WEBHOOK_RATE_LIMIT = 120;
const IDEMPOTENCY_HEADER = 'idempotency-key';

export interface IncomingWebhook {
  publicId: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, unknown>;
  rawBody: Buffer;
}

const unknownEndpoint = () =>
  new AppException(ErrorCode.NOT_FOUND, 'Webhook not found.', HttpStatus.NOT_FOUND);

/** Trigger output headers: lower-case, single values, secrets and signature removed. */
export function cleanHeaders(headers: IncomingWebhook['headers']): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const key = name.toLowerCase();
    if (value === undefined || SENSITIVE_HEADERS.has(key) || key === SIGNATURE_HEADER) continue;
    clean[key] = Array.isArray(value) ? value.join(', ') : value;
  }
  return clean;
}

/** JSON and form bodies become objects; anything else stays text; empty is null. */
export function parseBody(rawBody: Buffer, contentType: string | undefined): unknown {
  if (!rawBody.length) return null;
  const text = rawBody.toString('utf8');
  const type = (contentType ?? '').split(';')[0]!.trim().toLowerCase();
  if (type === 'application/json' || type.endsWith('+json')) {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'The body is not valid JSON.',
        HttpStatus.BAD_REQUEST,
      );
    }
  }
  if (type === 'application/x-www-form-urlencoded')
    return Object.fromEntries(new URLSearchParams(text));
  return text;
}

/** T3: checks a webhook request in the documented order, then creates and queues the run. */
@Injectable()
export class WebhookIntakeService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(WebhookEndpointsService) private readonly endpoints: WebhookEndpointsService,
    @Inject(ExecutionsService) private readonly executions: ExecutionsService,
  ) {}

  async receive(request: IncomingWebhook): Promise<{ data: { executionId: string } }> {
    if (!/^[\w-]{32}$/.test(request.publicId)) throw unknownEndpoint();
    const endpoint = await this.prisma.webhookEndpoint.findUnique({
      where: { publicId: request.publicId },
      include: { workflow: { select: { status: true, publishedVersionId: true } } },
    });
    const versionId = endpoint?.workflow.publishedVersionId;
    if (!endpoint || !endpoint.isActive || endpoint.workflow.status !== 'ACTIVE' || !versionId)
      throw unknownEndpoint();

    const method = request.method.toUpperCase();
    if (method !== 'POST' && method !== endpoint.method)
      throw new AppException(
        ErrorCode.METHOD_NOT_ALLOWED,
        `This webhook accepts POST and ${endpoint.method}.`,
        HttpStatus.METHOD_NOT_ALLOWED,
      );

    if (!(await this.limiter.consume(`webhook:${endpoint.id}`, WEBHOOK_RATE_LIMIT, 60_000)))
      throw new AppException(
        ErrorCode.RATE_LIMITED,
        'Too many requests for this webhook.',
        HttpStatus.TOO_MANY_REQUESTS,
      );

    const header = (name: string) => {
      const value = request.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };
    if (endpoint.requireSignature) {
      const check = verifyWebhookSignature({
        secret: this.endpoints.secretOf(endpoint.signingSecretEncrypted),
        rawBody: request.rawBody,
        timestamp: header(TIMESTAMP_HEADER),
        signature: header(SIGNATURE_HEADER),
      });
      if (check !== 'ok')
        throw new AppException(
          check === 'TIMESTAMP_OUT_OF_RANGE'
            ? ErrorCode.TIMESTAMP_OUT_OF_RANGE
            : ErrorCode.INVALID_SIGNATURE,
          check === 'TIMESTAMP_OUT_OF_RANGE'
            ? 'The timestamp is missing or more than 5 minutes off.'
            : 'The signature does not match.',
          HttpStatus.UNAUTHORIZED,
        );
    }

    const idempotencyKey = header(IDEMPOTENCY_HEADER);
    if (idempotencyKey !== undefined && (idempotencyKey.length < 1 || idempotencyKey.length > 255))
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Idempotency-Key must be 1 to 255 characters.',
        HttpStatus.BAD_REQUEST,
      );
    // Hashed so any key fits the 255-character dedupe column.
    const dedupeKey = idempotencyKey
      ? `wh:${endpoint.id}:${createHash('sha256').update(idempotencyKey).digest('hex')}`
      : null;
    if (dedupeKey) {
      const previous = await this.findDuplicate(endpoint.workflowId, dedupeKey);
      if (previous) return { data: { executionId: previous } };
    }

    await this.executions.assertQuota(endpoint.workspaceId);
    const triggerData = {
      body: parseBody(request.rawBody, header('content-type')),
      headers: cleanHeaders(request.headers),
      query: request.query,
    } as Prisma.InputJsonValue;
    let executionId: string;
    try {
      const execution = await this.prisma.execution.create({
        data: {
          workspaceId: endpoint.workspaceId,
          workflowId: endpoint.workflowId,
          workflowVersionId: versionId,
          mode: 'WEBHOOK',
          status: 'QUEUED',
          triggerNodeId: endpoint.nodeId,
          triggerData,
          dedupeKey,
          priority: EXECUTION_PRIORITY.WEBHOOK,
          queuedAt: new Date(),
        },
      });
      executionId = execution.id;
    } catch (error) {
      // Two requests with the same key at once: the unique constraint lets one through.
      if (dedupeKey && isUniqueViolation(error)) {
        const previous = await this.findDuplicate(endpoint.workflowId, dedupeKey);
        if (previous) return { data: { executionId: previous } };
      }
      throw error;
    }
    await this.executions.enqueue(executionId, EXECUTION_PRIORITY.WEBHOOK);
    return { data: { executionId } };
  }

  private async findDuplicate(workflowId: string, dedupeKey: string): Promise<string | null> {
    const row = await this.prisma.execution.findUnique({
      where: { workflowId_dedupeKey: { workflowId, dedupeKey } },
      select: { id: true },
    });
    return row?.id ?? null;
  }
}
