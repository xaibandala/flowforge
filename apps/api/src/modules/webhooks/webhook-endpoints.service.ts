import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type Prisma, PrismaClient } from '@flowforge/database';
import {
  decryptSecret,
  type Env,
  encryptSecret,
  type Keyring,
  keyring,
  randomToken,
} from '@flowforge/server-common';
import { API_PREFIX, ErrorCode, type WorkflowGraph } from '@flowforge/shared-types';
import { AppException } from '../../common/errors/app-exception.js';
import type { RequestContext } from '../../common/http/request-context.js';
import type { WorkspaceMembership } from '../../common/workspaces/workspace-access.guard.js';
import { ENV } from '../../infrastructure/infrastructure.module.js';
import { AuditService } from '../audit/audit.service.js';

type Tx = Prisma.TransactionClient;

export interface WebhookEndpointDto {
  nodeId: string;
  nodeName: string;
  url: string;
  method: string;
  requireSignature: boolean;
  isActive: boolean;
  signingSecret?: string;
}

const newSecret = () => `whsec_${randomToken(24)}`;

/**
 * Keeps `webhook_endpoints` in step with the published graph (one row per Webhook Trigger)
 * and serves T1/T2. Public ID and secret survive republishing (schema doc §6.1).
 */
@Injectable()
export class WebhookEndpointsService {
  private readonly key: Keyring;

  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.key = keyring(env);
  }

  /**
   * Creates endpoints for new Webhook Trigger nodes, updates existing ones, and turns off
   * endpoints whose node is gone. `graph` null turns every endpoint of the workflow off.
   */
  async sync(
    tx: Tx,
    workflow: { id: string; workspaceId: string },
    graph: WorkflowGraph | null,
    active: boolean,
  ): Promise<void> {
    if (!graph) {
      await tx.webhookEndpoint.updateMany({
        where: { workflowId: workflow.id },
        data: { isActive: false },
      });
      return;
    }
    const nodes = graph.nodes.filter((node) => node.type === 'webhookTrigger');
    const existing = new Set(
      (
        await tx.webhookEndpoint.findMany({
          where: { workflowId: workflow.id },
          select: { nodeId: true },
        })
      ).map((row) => row.nodeId),
    );
    for (const node of nodes) {
      const settings = {
        requireSignature: node.config['requireSignature'] === true,
        method: typeof node.config['method'] === 'string' ? node.config['method'] : 'POST',
        isActive: active,
      };
      if (existing.has(node.id))
        await tx.webhookEndpoint.update({
          where: { workflowId_nodeId: { workflowId: workflow.id, nodeId: node.id } },
          data: settings,
        });
      else
        await tx.webhookEndpoint.create({
          data: {
            ...settings,
            workflowId: workflow.id,
            workspaceId: workflow.workspaceId,
            nodeId: node.id,
            publicId: randomToken(24),
            signingSecretEncrypted: encryptSecret(newSecret(), this.key),
          },
        });
    }
    await tx.webhookEndpoint.updateMany({
      where: { workflowId: workflow.id, nodeId: { notIn: nodes.map((node) => node.id) } },
      data: { isActive: false },
    });
  }

  secretOf(stored: string): string {
    return decryptSecret(stored, this.key);
  }

  urlOf(publicId: string): string {
    return new URL(`/${API_PREFIX}/webhooks/${publicId}`, this.env.APP_URL).toString();
  }

  private async workflowOf(member: WorkspaceMembership, workflowId: string) {
    const workflow = await this.prisma.workflow.findFirst({
      where: { id: workflowId, workspaceId: member.workspaceId },
      include: { publishedVersion: { select: { graph: true } } },
    });
    if (!workflow)
      throw new AppException(ErrorCode.NOT_FOUND, 'Workflow not found.', HttpStatus.NOT_FOUND);
    return workflow;
  }

  /** T1: endpoints of the published version's Webhook Trigger nodes. */
  async list(member: WorkspaceMembership, workflowId: string, withSecrets: boolean) {
    const workflow = await this.workflowOf(member, workflowId);
    const graph = workflow.publishedVersion?.graph as unknown as WorkflowGraph | undefined;
    if (!graph) return { data: [] };
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    const rows = await this.prisma.webhookEndpoint.findMany({
      where: { workflowId, nodeId: { in: [...nodes.keys()] } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      data: rows.map((row): WebhookEndpointDto => ({
        nodeId: row.nodeId,
        nodeName: nodes.get(row.nodeId)?.name ?? row.nodeId,
        url: this.urlOf(row.publicId),
        method: row.method,
        requireSignature: row.requireSignature,
        isActive: row.isActive,
        ...(withSecrets ? { signingSecret: this.secretOf(row.signingSecretEncrypted) } : {}),
      })),
    };
  }

  /** T2: replaces the signing secret; senders must switch to the new one. */
  async rotateSecret(
    member: WorkspaceMembership,
    workflowId: string,
    nodeId: string,
    context: RequestContext,
  ) {
    await this.workflowOf(member, workflowId);
    const signingSecret = newSecret();
    const updated = await this.prisma.webhookEndpoint.updateMany({
      where: { workflowId, nodeId },
      data: { signingSecretEncrypted: encryptSecret(signingSecret, this.key) },
    });
    if (!updated.count)
      throw new AppException(ErrorCode.NOT_FOUND, 'Webhook not found.', HttpStatus.NOT_FOUND);
    await this.audit.record({
      action: 'webhook.secret_rotated',
      actorUserId: member.userId,
      workspaceId: member.workspaceId,
      targetType: 'workflow',
      targetId: workflowId,
      metadata: { nodeId },
      context,
    });
    return { data: { signingSecret } };
  }
}
