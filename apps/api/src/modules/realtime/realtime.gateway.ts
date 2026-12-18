import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { PrismaClient } from '@flowforge/database';
import { type Env, realtimeKey } from '@flowforge/server-common';
import {
  type ClientToServerEvents,
  executionRoom,
  hasPermission,
  type JoinAck,
  type Permission,
  type ServerToClientEvents,
  workspaceRoom,
} from '@flowforge/shared-types';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import { Server, type Socket } from 'socket.io';
import { ENV } from '../../infrastructure/infrastructure.module.js';
import { AccessTokenService } from '../auth/access-token.service.js';

interface SocketData {
  userId: string;
  /** executionId → workspaceId of the execution rooms this socket joined. */
  executions: Record<string, string>;
}

type AppServer = Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>;
type AppSocket = Socket<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

const ID_PATTERN = /^[0-9a-f-]{36}$/i;
const userRoom = (userId: string) => `user:${userId}`;

/**
 * Socket.IO gateway (api spec §4). Workers emit into rooms through the Redis emitter; the
 * Redis adapter delivers to sockets on every API instance. A socket joins a room only after
 * the same membership and permission checks as REST.
 */
@Injectable()
export class RealtimeGateway implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Realtime');
  private io?: AppServer;
  private readonly clients: Redis[] = [];

  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Inject(Redis) private readonly redis: Redis,
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(AccessTokenService) private readonly tokens: AccessTokenService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    const pub = this.redis.duplicate();
    const sub = this.redis.duplicate();
    this.clients.push(pub, sub);
    const io: AppServer = new Server(this.host.httpAdapter.getHttpServer(), {
      path: '/socket.io',
      cors: { origin: [this.env.APP_URL], credentials: true },
      adapter: createAdapter(pub, sub, { key: realtimeKey(this.env.QUEUE_PREFIX) }),
    });
    io.use((socket, next) => {
      const token = (socket.handshake.auth as { token?: unknown }).token;
      if (typeof token !== 'string') return next(new Error('UNAUTHENTICATED'));
      this.tokens.verify(token).then(
        (user) => {
          socket.data.userId = user.id;
          socket.data.executions = {};
          next();
        },
        () => next(new Error('UNAUTHENTICATED')),
      );
    });
    io.on('connection', (socket) => this.onConnection(socket));
    this.io = io;
  }

  private onConnection(socket: AppSocket): void {
    void socket.join(userRoom(socket.data.userId));
    socket.on('workspace:join', (body, ack) => {
      void this.joinWorkspace(socket, body).then(ack, () => ack({ ok: false, code: 'ERROR' }));
    });
    socket.on('execution:join', (body, ack) => {
      void this.joinExecution(socket, body).then(ack, () => ack({ ok: false, code: 'ERROR' }));
    });
    socket.on('execution:leave', (body) => {
      if (typeof body?.executionId !== 'string') return;
      delete socket.data.executions[body.executionId];
      void socket.leave(executionRoom(body.executionId));
    });
  }

  private async allowed(userId: string, workspaceId: unknown, permission: Permission) {
    if (typeof workspaceId !== 'string' || !ID_PATTERN.test(workspaceId)) return false;
    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });
    return !!member && hasPermission(member.role, permission);
  }

  private async joinWorkspace(socket: AppSocket, body: { workspaceId: string }): Promise<JoinAck> {
    if (!(await this.allowed(socket.data.userId, body?.workspaceId, 'workspace.read')))
      return { ok: false, code: 'NOT_FOUND' };
    await socket.join(workspaceRoom(body.workspaceId));
    return { ok: true };
  }

  private async joinExecution(
    socket: AppSocket,
    body: { workspaceId: string; executionId: string },
  ): Promise<JoinAck> {
    if (!(await this.allowed(socket.data.userId, body?.workspaceId, 'executions.read')))
      return { ok: false, code: 'NOT_FOUND' };
    if (typeof body.executionId !== 'string' || !ID_PATTERN.test(body.executionId))
      return { ok: false, code: 'NOT_FOUND' };
    const execution = await this.prisma.execution.findFirst({
      where: { id: body.executionId, workspaceId: body.workspaceId },
      select: { eventSeq: true },
    });
    if (!execution) return { ok: false, code: 'NOT_FOUND' };
    socket.data.executions[body.executionId] = body.workspaceId;
    await socket.join(executionRoom(body.executionId));
    // Join first, then read the sequence: an event between the two is at worst seen twice.
    const latest = await this.prisma.execution.findUnique({
      where: { id: body.executionId },
      select: { eventSeq: true },
    });
    return { ok: true, eventSeq: latest?.eventSeq ?? execution.eventSeq };
  }

  /**
   * M3: a removed member stops receiving the workspace's events at once, on every API
   * instance (the adapter forwards the leave).
   */
  async removeFromWorkspace(userId: string, workspaceId: string): Promise<void> {
    if (!this.io) return;
    try {
      const sockets = await this.io.in(userRoom(userId)).fetchSockets();
      for (const socket of sockets) {
        const rooms = Object.entries(socket.data.executions ?? {})
          .filter(([, owner]) => owner === workspaceId)
          .map(([executionId]) => executionRoom(executionId));
        socket.leave(workspaceRoom(workspaceId));
        for (const room of rooms) socket.leave(room);
      }
    } catch (error) {
      this.logger.warn(
        { userId, workspaceId, error: (error as Error).message },
        'Could not remove sockets from workspace rooms',
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await new Promise<void>((done) => (this.io ? this.io.close(() => done()) : done()));
    await Promise.all(this.clients.map((client) => client.quit().catch(() => undefined)));
  }
}
