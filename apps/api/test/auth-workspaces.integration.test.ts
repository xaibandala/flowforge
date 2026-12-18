import { randomUUID } from 'node:crypto';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@flowforge/database';
import { parseEnv } from '@flowforge/server-common';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/infrastructure/infrastructure.module.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { type MailMessage } from '../src/modules/mail/mail-templates.js';
import { RedisThrottlerStorage } from '../src/common/throttling/redis-throttler.storage.js';
import { hashOpaqueToken } from '../src/modules/auth/opaque-token.js';
import { LOCKOUT_MAX_FAILURES, LoginLockout } from '../src/modules/auth/login-lockout.service.js';

const enabled = process.env['RUN_INTEGRATION'] === '1';
const runId = randomUUID();
const password = 'a unique test password 986!';
interface Account {
  id: string;
  email: string;
  token: string;
  cookie: string;
  personalId: string;
}
const messages: MailMessage[] = [];
const accounts: Account[] = [];
let app: INestApplication;
let db: PrismaClient;
let redis: Redis;
let owner: Account;
let viewer: Account;
let admin: Account;
let outsider: Account;
let workspaceId: string;
let viewerMemberId: string;
let ownerMemberId: string;
let adminMemberId: string;
const prefix = 'ff:integration:' + runId;
const origin = 'http://localhost:5173';
const v1 = '/api/v1';

function server() {
  return app.getHttpServer();
}
function cookieOf(response: request.Response): string {
  const value = response.headers['set-cookie'] as unknown as string[];
  return value[0]!.split(';')[0]!;
}
function emailToken(email: string, route: string): string {
  const mail = messages.findLast((message) => message.to === email && message.text.includes(route));
  if (!mail) throw new Error('Expected email was not sent');
  const link = mail.text.match(/https?:\/\/[^\s<>]+/);
  if (!link) throw new Error('Expected email link');
  const url = new URL(link[0]);
  return url.searchParams.get('token') ?? url.pathname.split('/').at(-1)!;
}
async function register(name: string): Promise<Account> {
  const email = name.toLowerCase() + '-' + runId + '@example.test';
  const response = await request(server())
    .post(v1 + '/auth/register')
    .send({ email, name, password })
    .expect(201);
  const account = {
    id: response.body.data.user.id,
    email,
    token: response.body.data.accessToken,
    cookie: cookieOf(response),
    personalId: '',
  };
  accounts.push(account);
  const me = await request(server())
    .get(v1 + '/auth/me')
    .auth(account.token, { type: 'bearer' })
    .expect(200);
  account.personalId = me.body.data.workspaces[0].id;
  return account;
}

describe.skipIf(!enabled)('authentication and workspaces with MySQL and Redis', () => {
  beforeAll(async () => {
    const env = parseEnv({ ...process.env, APP_URL: origin, LOG_LEVEL: 'fatal' });
    if (!new URL(env.DATABASE_URL).pathname.endsWith('_test'))
      throw new Error('Use a dedicated _test database.');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(env)
      .overrideProvider(MailService)
      .useValue({
        send: async (message: MailMessage) => {
          messages.push(message);
          return true;
        },
        appUrl: (path: string, query: Record<string, string> = {}) => {
          const url = new URL(path, origin);
          for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
          return url.toString();
        },
      })
      .overrideProvider(RedisThrottlerStorage)
      .useFactory({
        inject: [Redis],
        factory: (client: Redis) => new RedisThrottlerStorage(client, prefix),
      })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app, env);
    await app.init();
    db = app.get(PrismaClient);
    redis = app.get(Redis);
    owner = await register('Owner');
    viewer = await register('Viewer');
    admin = await register('Admin');
    outsider = await register('Outsider');
    await request(server())
      .post(v1 + '/auth/verify-email')
      .send({ token: emailToken(owner.email, '/verify-email') })
      .expect(200);
  }, 60_000);

  beforeEach(async () => {
    workspaceId = '';
    // Each test starts with a fresh route-limit window under this suite's prefix.
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', prefix + '*', 'COUNT', 100);
      cursor = next;
      if (keys.length) await redis.del(...keys);
    } while (cursor !== '0');
    const workspace = await request(server())
      .post(v1 + '/workspaces')
      .auth(owner.token, { type: 'bearer' })
      .send({ name: 'Team ' + runId })
      .expect(201);
    workspaceId = workspace.body.data.id;
    viewerMemberId = (
      await db.workspaceMember.create({ data: { workspaceId, userId: viewer.id, role: 'VIEWER' } })
    ).id;
    adminMemberId = (
      await db.workspaceMember.create({ data: { workspaceId, userId: admin.id, role: 'ADMIN' } })
    ).id;
    ownerMemberId = (
      await db.workspaceMember.findUniqueOrThrow({
        where: { workspaceId_userId: { workspaceId, userId: owner.id } },
      })
    ).id;
  }, 30_000);

  afterEach(async () => {
    if (db && workspaceId) await db.workspace.deleteMany({ where: { id: workspaceId } });
  }, 30_000);

  afterAll(async () => {
    if (db) {
      const ids = accounts.map((account) => account.id);
      await db.workspace.deleteMany({ where: { createdById: { in: ids } } });
      await db.auditLog.deleteMany({ where: { actorUserId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    }
    if (redis) {
      let cursor = '0';
      do {
        const result = await redis.scan(cursor, 'MATCH', prefix + '*', 'COUNT', 100);
        cursor = result[0];
        if (result[1].length) await redis.del(...result[1]);
      } while (cursor !== '0');
    }
    await app?.close();
  }, 30_000);

  it('registers with a personal workspace, Argon2id hash and hashed opaque tokens', async () => {
    const record = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(record.passwordHash).toMatch(/^\$argon2id\$/);
    expect(record.passwordHash).not.toBe(password);
    const workspace = await db.workspace.findUniqueOrThrow({ where: { id: owner.personalId } });
    expect(workspace.isPersonal).toBe(true);
    const raw = owner.cookie.split('=')[1]!;
    expect(await db.refreshToken.findUnique({ where: { tokenHash: raw } })).toBeNull();
    expect(
      await db.refreshToken.findUnique({ where: { tokenHash: hashOpaqueToken(raw) } }),
    ).not.toBeNull();
  });

  it('enforces validation, duplicate email and verification single use', async () => {
    await request(server())
      .post(v1 + '/auth/register')
      .send({ email: owner.email, name: 'Name', password: 'short' })
      .expect(400);
    const duplicate = await request(server())
      .post(v1 + '/auth/register')
      .send({ email: owner.email.toUpperCase(), name: 'Name', password })
      .expect(409);
    expect(duplicate.body.error.code).toBe('EMAIL_TAKEN');
    const used = await request(server())
      .post(v1 + '/auth/verify-email')
      .send({ token: emailToken(owner.email, '/verify-email') })
      .expect(400);
    expect(used.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
    await request(server())
      .post(v1 + '/auth/resend-verification')
      .auth(owner.token, { type: 'bearer' })
      .expect(409);
    await request(server())
      .post(v1 + '/auth/resend-verification')
      .auth(viewer.token, { type: 'bearer' })
      .expect(204);
  });

  it('returns the same error for an unknown email and an incorrect password', async () => {
    for (const email of [owner.email, 'missing-' + runId + '@example.test']) {
      const response = await request(server())
        .post(v1 + '/auth/login')
        .send({ email, password: 'incorrect password' })
        .expect(401);
      expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
    }
    await request(server())
      .get(v1 + '/auth/me')
      .expect(401);
  });

  it('rotates cookies, rejects foreign origins, revokes reused families and audits reuse', async () => {
    const auditCount = await db.auditLog.count({
      where: { actorUserId: owner.id, action: 'auth.token_reuse_detected' },
    });
    const login = await request(server())
      .post(v1 + '/auth/login')
      .send({ email: owner.email, password })
      .expect(200);
    const oldCookie = cookieOf(login);
    expect((login.headers['set-cookie'] as unknown as string[])[0]!).toContain('HttpOnly');
    expect((login.headers['set-cookie'] as unknown as string[])[0]!).toContain('SameSite=Strict');
    expect((login.headers['set-cookie'] as unknown as string[])[0]!).toContain('Path=/api/v1/auth');
    await request(server())
      .post(v1 + '/auth/refresh')
      .set('Cookie', oldCookie)
      .set('Origin', 'https://other.example')
      .expect(403);
    const rotated = await request(server())
      .post(v1 + '/auth/refresh')
      .set('Cookie', oldCookie)
      .set('Origin', origin)
      .expect(200);
    const reused = await request(server())
      .post(v1 + '/auth/refresh')
      .set('Cookie', oldCookie)
      .set('Origin', origin)
      .expect(401);
    expect(reused.body.error.code).toBe('REFRESH_TOKEN_REUSED');
    await request(server())
      .post(v1 + '/auth/refresh')
      .set('Cookie', cookieOf(rotated))
      .set('Origin', origin)
      .expect(401);
    expect(
      await db.auditLog.count({
        where: { actorUserId: owner.id, action: 'auth.token_reuse_detected' },
      }),
    ).toBe(auditCount + 1);
  });

  it('refreshes a session after a page reload and logs out idempotently', async () => {
    const refreshed = await request(server())
      .post(v1 + '/auth/refresh')
      .set('Cookie', viewer.cookie)
      .set('Origin', origin)
      .expect(200);
    viewer.cookie = cookieOf(refreshed);
    await request(server())
      .get(v1 + '/auth/me')
      .auth(refreshed.body.data.accessToken, { type: 'bearer' })
      .expect(200);
    await request(server())
      .post(v1 + '/auth/logout')
      .set('Cookie', viewer.cookie)
      .set('Origin', origin)
      .send({})
      .expect(204);
    await request(server())
      .post(v1 + '/auth/refresh')
      .set('Cookie', viewer.cookie)
      .set('Origin', origin)
      .expect(401);
    await request(server())
      .post(v1 + '/auth/logout')
      .set('Origin', origin)
      .send({})
      .expect(204);
  });

  it('lists and updates profile and requires verification to create workspaces', async () => {
    await request(server())
      .patch(v1 + '/users/me')
      .auth(owner.token, { type: 'bearer' })
      .send({ name: 'Updated Owner' })
      .expect(200);
    const workspaces = await request(server())
      .get(v1 + '/workspaces')
      .auth(owner.token, { type: 'bearer' })
      .expect(200);
    expect(workspaces.body.data).toHaveLength(2);
    await request(server())
      .post(v1 + '/workspaces')
      .auth(outsider.token, { type: 'bearer' })
      .send({ name: 'Unverified' })
      .expect(403);
    await request(server())
      .patch(v1 + '/workspaces/' + workspaceId)
      .auth(owner.token, { type: 'bearer' })
      .send({ name: 'Renamed team' })
      .expect(200);
  });

  it('returns 404 on every workspace endpoint to a non-member', async () => {
    const base = v1 + '/workspaces/' + workspaceId;
    const cases: [string, string, unknown?][] = [
      ['get', base],
      ['patch', base, { name: 'Attack' }],
      ['delete', base, { confirmName: 'Renamed team' }],
      ['post', base + '/transfer-ownership', { memberId: viewerMemberId }],
      ['get', base + '/members'],
      ['patch', base + '/members/' + viewerMemberId, { role: 'ADMIN' }],
      ['delete', base + '/members/' + viewerMemberId],
      ['get', base + '/invitations'],
      ['post', base + '/invitations', { email: outsider.email, role: 'EDITOR' }],
      ['delete', base + '/invitations/' + randomUUID()],
    ];
    for (const [method, path, body] of cases) {
      const agent = request(server());
      const call =
        method === 'get'
          ? agent.get(path)
          : method === 'patch'
            ? agent.patch(path)
            : method === 'delete'
              ? agent.delete(path)
              : agent.post(path);
      const response = await call
        .auth(outsider.token, { type: 'bearer' })
        .send(body ?? {})
        .expect(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('enforces Viewer and Admin permissions and scopes member IDs', async () => {
    const base = v1 + '/workspaces/' + workspaceId;
    await request(server())
      .get(base + '/members?pageSize=1')
      .auth(viewer.token, { type: 'bearer' })
      .expect(200);
    await request(server())
      .get(base + '/members?pageSize=101')
      .auth(viewer.token, { type: 'bearer' })
      .expect(400);
    await request(server())
      .post(base + '/invitations')
      .auth(viewer.token, { type: 'bearer' })
      .send({ email: outsider.email, role: 'EDITOR' })
      .expect(403);
    await request(server())
      .patch(base + '/members/' + viewerMemberId)
      .auth(admin.token, { type: 'bearer' })
      .send({ role: 'ADMIN' })
      .expect(403);
    await request(server())
      .delete(base + '/members/' + ownerMemberId)
      .auth(admin.token, { type: 'bearer' })
      .expect(403);
    await request(server())
      .post(base + '/transfer-ownership')
      .auth(admin.token, { type: 'bearer' })
      .send({ memberId: viewerMemberId })
      .expect(403);
    const outsiderMember = await db.workspaceMember.findFirstOrThrow({
      where: { workspaceId: outsider.personalId },
    });
    await request(server())
      .patch(base + '/members/' + outsiderMember.id)
      .auth(owner.token, { type: 'bearer' })
      .send({ role: 'EDITOR' })
      .expect(404);
    await request(server())
      .delete(base + '/members/' + ownerMemberId)
      .auth(owner.token, { type: 'bearer' })
      .expect(409);
    await request(server())
      .patch(base + '/members/' + viewerMemberId)
      .auth(owner.token, { type: 'bearer' })
      .send({ role: 'EDITOR' })
      .expect(200);
    await request(server())
      .patch(base + '/members/' + viewerMemberId)
      .auth(owner.token, { type: 'bearer' })
      .send({ role: 'VIEWER' })
      .expect(200);
  });

  it('invites, previews, accepts once and revokes invitations', async () => {
    const base = v1 + '/workspaces/' + workspaceId + '/invitations';
    const invitation = await request(server())
      .post(base)
      .auth(owner.token, { type: 'bearer' })
      .send({ email: outsider.email, role: 'EDITOR' })
      .expect(201);
    await request(server())
      .post(base)
      .auth(owner.token, { type: 'bearer' })
      .send({ email: outsider.email, role: 'EDITOR' })
      .expect(409);
    const token = emailToken(outsider.email, '/invitations/');
    await request(server())
      .get(v1 + '/invitations/' + token)
      .expect(200);
    await request(server())
      .post(v1 + '/invitations/' + token + '/accept')
      .auth(viewer.token, { type: 'bearer' })
      .expect(403);
    const accepted = await request(server())
      .post(v1 + '/invitations/' + token + '/accept')
      .auth(outsider.token, { type: 'bearer' })
      .expect(200);
    expect(accepted.body.data.workspace.id).toBe(workspaceId);
    await request(server())
      .post(v1 + '/invitations/' + token + '/accept')
      .auth(outsider.token, { type: 'bearer' })
      .expect(404);
    const pending = await request(server())
      .get(base)
      .auth(owner.token, { type: 'bearer' })
      .expect(200);
    expect(
      pending.body.data.some((item: { id: string }) => item.id === invitation.body.data.id),
    ).toBe(false);
    const revokedEmail = 'revoked-' + runId + '@example.test';
    const revoked = await request(server())
      .post(base)
      .auth(owner.token, { type: 'bearer' })
      .send({ email: revokedEmail, role: 'VIEWER' })
      .expect(201);
    await request(server())
      .delete(base + '/' + revoked.body.data.id)
      .auth(owner.token, { type: 'bearer' })
      .expect(204);
    await request(server())
      .get(v1 + '/invitations/' + emailToken(revokedEmail, '/invitations/'))
      .expect(404);
  });

  it('changes passwords, rejects bad current passwords and resets via single-use links', async () => {
    await request(server())
      .post(v1 + '/users/me/change-password')
      .auth(admin.token, { type: 'bearer' })
      .send({ currentPassword: 'wrong', newPassword: password + 'new' })
      .expect(400);
    await request(server())
      .post(v1 + '/users/me/change-password')
      .auth(admin.token, { type: 'bearer' })
      .send({ currentPassword: password, newPassword: password + 'new' })
      .expect(204);
    await request(server())
      .post(v1 + '/auth/forgot-password')
      .send({ email: admin.email })
      .expect(204);
    await request(server())
      .post(v1 + '/auth/forgot-password')
      .send({ email: 'missing-' + runId + '@example.test' })
      .expect(204);
    const token = emailToken(admin.email, '/reset-password');
    await request(server())
      .post(v1 + '/auth/reset-password')
      .send({ token, password })
      .expect(204);
    await request(server())
      .post(v1 + '/auth/reset-password')
      .send({ token, password })
      .expect(400);
    await request(server())
      .post(v1 + '/auth/refresh')
      .set('Cookie', admin.cookie)
      .set('Origin', origin)
      .expect(401);
  });

  it('transfers ownership atomically, lets members leave and protects personal workspaces', async () => {
    const base = v1 + '/workspaces/' + workspaceId;
    await request(server())
      .post(base + '/transfer-ownership')
      .auth(owner.token, { type: 'bearer' })
      .send({ memberId: adminMemberId })
      .expect(200);
    expect(await db.workspaceMember.count({ where: { workspaceId, role: 'OWNER' } })).toBe(1);
    await request(server())
      .delete(base + '/members/' + viewerMemberId)
      .auth(viewer.token, { type: 'bearer' })
      .expect(204);
    await request(server()).get(base).auth(viewer.token, { type: 'bearer' }).expect(404);
    await request(server())
      .delete(v1 + '/workspaces/' + owner.personalId)
      .auth(owner.token, { type: 'bearer' })
      .send({ confirmName: "Owner's workspace" })
      .expect(409);
    await request(server())
      .delete(base)
      .auth(admin.token, { type: 'bearer' })
      .send({ confirmName: 'wrong' })
      .expect(400);
    await request(server())
      .delete(base)
      .auth(admin.token, { type: 'bearer' })
      .send({ confirmName: 'Team ' + runId })
      .expect(204);
  });

  it('revokes the family after concurrent refreshes using the same cookie', async () => {
    const login = await request(server())
      .post(v1 + '/auth/login')
      .send({ email: owner.email, password })
      .expect(200);
    const cookie = cookieOf(login);
    const results = await Promise.all(
      [0, 1].map(() =>
        request(server())
          .post(v1 + '/auth/refresh')
          .set('Cookie', cookie)
          .set('Origin', origin),
      ),
    );
    expect(results.map((response) => response.status).sort()).toEqual([200, 401]);
    const success = results.find((response) => response.status === 200)!;
    await request(server())
      .post(v1 + '/auth/refresh')
      .set('Cookie', cookieOf(success))
      .set('Origin', origin)
      .expect(401);
  });

  it('logs out all devices by revoking every refresh family', async () => {
    const first = await request(server())
      .post(v1 + '/auth/login')
      .send({ email: outsider.email, password })
      .expect(200);
    const second = await request(server())
      .post(v1 + '/auth/login')
      .send({ email: outsider.email, password })
      .expect(200);
    await request(server())
      .post(v1 + '/auth/logout')
      .set('Cookie', cookieOf(first))
      .set('Origin', origin)
      .send({ allDevices: true })
      .expect(204);
    for (const response of [first, second]) {
      await request(server())
        .post(v1 + '/auth/refresh')
        .set('Cookie', cookieOf(response))
        .set('Origin', origin)
        .expect(401);
    }
  });

  it('keeps exactly one owner when ownership transfers race', async () => {
    const results = await Promise.all(
      [viewerMemberId, adminMemberId].map((memberId) =>
        request(server())
          .post(v1 + '/workspaces/' + workspaceId + '/transfer-ownership')
          .auth(owner.token, { type: 'bearer' })
          .send({ memberId }),
      ),
    );
    expect(results.map((response) => response.status).sort()).toEqual([200, 403]);
    expect(await db.workspaceMember.count({ where: { workspaceId, role: 'OWNER' } })).toBe(1);
  });

  it('locks sign-in for an email after repeated failures, also for unknown emails', async () => {
    const lockout = app.get(LoginLockout);
    const unknown = `nobody-${randomUUID()}@example.test`;
    for (let index = 1; index < LOCKOUT_MAX_FAILURES; index++) await lockout.fail(owner.email);
    // The last allowed failure goes through the route and locks the account.
    await request(server())
      .post(v1 + '/auth/login')
      .send({ email: owner.email, password: 'wrong' })
      .expect(401);
    const locked = await request(server())
      .post(v1 + '/auth/login')
      .send({ email: owner.email, password })
      .expect(429);
    expect(locked.body.error).toMatchObject({ code: 'ACCOUNT_LOCKED' });
    expect(locked.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    expect(
      await db.auditLog.count({ where: { actorUserId: owner.id, action: 'auth.locked' } }),
    ).toBe(1);

    // Unknown emails lock the same way, so a lock does not reveal an account.
    for (let index = 0; index < LOCKOUT_MAX_FAILURES; index++) await lockout.fail(unknown);
    const unknownLocked = await request(server())
      .post(v1 + '/auth/login')
      .send({ email: unknown, password })
      .expect(429);
    expect(unknownLocked.body.error.code).toBe('ACCOUNT_LOCKED');

    await lockout.clear(owner.email);
    await lockout.clear(unknown);
    await request(server())
      .post(v1 + '/auth/login')
      .send({ email: owner.email, password })
      .expect(200);
  });

  it('enforces the Redis-backed login limit', async () => {
    let status = 0;
    for (let index = 0; index < 11; index++) {
      status = (
        await request(server())
          .post(v1 + '/auth/login')
          .send({ email: owner.email, password: 'wrong' })
      ).status;
      if (status === 429) break;
    }
    expect(status).toBe(429);
    await app.get(LoginLockout).clear(owner.email);
  });

  it('creates, filters, publishes and restores workflows with revision and role checks', async () => {
    const base = v1 + '/workspaces/' + workspaceId;
    const asOwner = () => ({ Authorization: 'Bearer ' + owner.token });
    const tag = await request(server())
      .post(base + '/tags')
      .set(asOwner())
      .send({ name: 'Finance', color: '#336699' })
      .expect(201);
    const duplicateTags = await request(server())
      .post(base + '/workflows')
      .set(asOwner())
      .send({ name: 'Invalid', tagIds: [tag.body.data.id, tag.body.data.id] })
      .expect(400);
    expect(duplicateTags.body.error.code).toBe('VALIDATION_ERROR');
    const created = await request(server())
      .post(base + '/workflows')
      .set(asOwner())
      .send({ name: 'Invoices', tagIds: [tag.body.data.id] })
      .expect(201);
    const id = created.body.data.id as string;
    expect(created.body.data.draftRevision).toBe(1);
    expect(created.body.data.draftGraph.nodes[0].type).toBe('manualTrigger');

    const listed = await request(server())
      .get(base + '/workflows')
      .query({ search: 'Invoice', tagId: tag.body.data.id })
      .auth(viewer.token, { type: 'bearer' })
      .expect(200);
    expect(listed.body.meta.total).toBe(1);
    expect(listed.body.data[0].id).toBe(id);
    await request(server())
      .post(base + '/workflows')
      .auth(viewer.token, { type: 'bearer' })
      .send({ name: 'Forbidden' })
      .expect(403);
    await request(server())
      .get(base + '/workflows/' + id)
      .auth(outsider.token, { type: 'bearer' })
      .expect(404);

    const edited = await request(server())
      .patch(base + '/workflows/' + id)
      .set(asOwner())
      .send({ expectedRevision: 1, name: 'Invoices v2' })
      .expect(200);
    expect(edited.body.data.draftRevision).toBe(2);
    const stale = await request(server())
      .patch(base + '/workflows/' + id)
      .set(asOwner())
      .send({ expectedRevision: 1, name: 'Stale' })
      .expect(409);
    expect(stale.body.error.code).toBe('WORKFLOW_REVISION_CONFLICT');
    expect(stale.body.error.details.currentRevision).toBe(2);

    const published = await request(server())
      .post(base + '/workflows/' + id + '/publish')
      .set(asOwner())
      .send({ expectedRevision: 2 })
      .expect(201);
    expect(published.body.data.version.versionNumber).toBe(1);
    expect(published.body.data.workflow.status).toBe('INACTIVE');
    const versions = await request(server())
      .get(base + '/workflows/' + id + '/versions')
      .set(asOwner())
      .expect(200);
    expect(versions.body.data[0].isCurrent).toBe(true);
    const restored = await request(server())
      .post(base + '/workflows/' + id + '/versions/' + versions.body.data[0].id + '/restore')
      .set(asOwner())
      .send({ expectedRevision: 2 })
      .expect(200);
    expect(restored.body.data.draftRevision).toBe(3);
    expect(restored.body.data.hasUnpublishedChanges).toBe(false);
    const noChanges = await request(server())
      .post(base + '/workflows/' + id + '/publish')
      .set(asOwner())
      .send({ expectedRevision: 3 })
      .expect(409);
    expect(noChanges.body.error.code).toBe('NO_CHANGES');

    const invalidRestore = await request(server())
      .post(base + '/workflows/' + id + '/restore')
      .set(asOwner())
      .expect(409);
    expect(invalidRestore.body.error.code).toBe('CONFLICT');

    await request(server())
      .post(base + '/workflows/' + id + '/archive')
      .set(asOwner())
      .expect(200);
    const archivedList = await request(server())
      .get(base + '/workflows')
      .set(asOwner())
      .expect(200);
    expect(archivedList.body.meta.total).toBe(0);
    await request(server())
      .post(base + '/workflows/' + id + '/restore')
      .set(asOwner())
      .expect(200);
    await request(server())
      .delete(base + '/workflows/' + id)
      .set(asOwner())
      .expect(204);
  });

  it('renames tags and updates workflow tag assignments within a workspace', async () => {
    const base = v1 + '/workspaces/' + workspaceId;
    const auth = { Authorization: 'Bearer ' + owner.token };
    const tag = await request(server())
      .post(base + '/tags')
      .set(auth)
      .send({ name: 'Old', color: '#336699' })
      .expect(201);
    const tagId = tag.body.data.id as string;
    const duplicate = await request(server())
      .post(base + '/tags')
      .set(auth)
      .send({ name: 'Old', color: '#336699' })
      .expect(409);
    expect(duplicate.body.error.code).toBe('TAG_EXISTS');
    const updatedTag = await request(server())
      .patch(base + '/tags/' + tagId)
      .set(auth)
      .send({ name: 'Finance', color: '#112233' })
      .expect(200);
    expect(updatedTag.body.data.name).toBe('Finance');
    await request(server())
      .patch(base + '/tags/' + tagId)
      .auth(viewer.token, { type: 'bearer' })
      .send({ name: 'Forbidden' })
      .expect(403);
    const workflow = await request(server())
      .post(base + '/workflows')
      .set(auth)
      .send({ name: 'Budget' })
      .expect(201);
    const id = workflow.body.data.id as string;
    const assigned = await request(server())
      .patch(base + '/workflows/' + id)
      .set(auth)
      .send({ expectedRevision: 1, tagIds: [tagId] })
      .expect(200);
    expect(assigned.body.data.tags.map((item: { id: string }) => item.id)).toEqual([tagId]);
    const filtered = await request(server())
      .get(base + '/workflows')
      .set(auth)
      .query({ tagId })
      .expect(200);
    expect(filtered.body.meta.total).toBe(1);
    await request(server())
      .delete(base + '/tags/' + tagId)
      .set(auth)
      .expect(204);
    const afterDelete = await request(server())
      .get(base + '/workflows/' + id)
      .set(auth)
      .expect(200);
    expect(afterDelete.body.data.tags).toEqual([]);
  });

  it('paginates workflows and keeps published graphs immutable across later drafts', async () => {
    const base = v1 + '/workspaces/' + workspaceId + '/workflows';
    const auth = { Authorization: 'Bearer ' + owner.token };
    const first = await request(server()).post(base).set(auth).send({ name: 'Alpha' }).expect(201);
    await request(server()).post(base).set(auth).send({ name: 'Beta' }).expect(201);
    const id = first.body.data.id as string;
    const page = await request(server())
      .get(base)
      .set(auth)
      .query({ status: 'DRAFT', pageSize: 1, page: 2, sort: 'name' })
      .expect(200);
    expect(page.body.meta).toMatchObject({ page: 2, pageSize: 1, total: 2 });
    expect(page.body.data[0].name).toBe('Beta');

    const firstPublish = await request(server())
      .post(base + '/' + id + '/publish')
      .set(auth)
      .send({ expectedRevision: 1 })
      .expect(201);
    const v1Id = firstPublish.body.data.version.id as string;
    const graph = first.body.data.draftGraph;
    const editedGraph = {
      ...graph,
      nodes: [
        ...graph.nodes,
        {
          id: 'task-1',
          type: 'logMessage',
          typeVersion: 1,
          name: 'Task',
          position: { x: 200, y: 0 },
          config: { level: 'info', message: 'Started {{ $trigger }}' },
          credentials: {},
          settings: {},
        },
      ],
      edges: [
        {
          id: 'e-1',
          source: 'manual-trigger',
          sourceHandle: 'main',
          target: 'task-1',
          targetHandle: 'main',
        },
      ],
    };
    const changed = await request(server())
      .patch(base + '/' + id)
      .set(auth)
      .send({ expectedRevision: 1, graph: editedGraph })
      .expect(200);
    expect(changed.body.data.hasUnpublishedChanges).toBe(true);
    const secondPublish = await request(server())
      .post(base + '/' + id + '/publish')
      .set(auth)
      .send({ expectedRevision: 2 })
      .expect(201);
    expect(secondPublish.body.data.version.versionNumber).toBe(2);
    const oldVersion = await request(server())
      .get(base + '/' + id + '/versions/' + v1Id)
      .auth(viewer.token, { type: 'bearer' })
      .expect(200);
    expect(oldVersion.body.data.graph.nodes).toHaveLength(1);
    const versionsPage = await request(server())
      .get(base + '/' + id + '/versions')
      .set(auth)
      .query({ page: 2, pageSize: 1 })
      .expect(200);
    expect(versionsPage.body.data[0].id).toBe(v1Id);
    const duplicated = await request(server())
      .post(base + '/' + id + '/duplicate')
      .set(auth)
      .send({})
      .expect(201);
    expect(duplicated.body.data).toMatchObject({ name: 'Alpha (copy)', status: 'DRAFT' });
    expect(duplicated.body.data.draftGraph.nodes).toHaveLength(2);
    await request(server())
      .post(base + '/' + id + '/publish')
      .auth(viewer.token, { type: 'bearer' })
      .send({ expectedRevision: 2 })
      .expect(403);

    const restored = await request(server())
      .post(base + '/' + id + '/versions/' + v1Id + '/restore')
      .set(auth)
      .send({ expectedRevision: 2 })
      .expect(200);
    expect(restored.body.data).toMatchObject({ draftRevision: 3, hasUnpublishedChanges: true });
    const stale = await request(server())
      .post(base + '/' + id + '/versions/' + v1Id + '/restore')
      .set(auth)
      .send({ expectedRevision: 2 })
      .expect(409);
    expect(stale.body.error.code).toBe('WORKFLOW_REVISION_CONFLICT');
  });

  it('validates drafts and refuses to publish invalid workflows with the same issues', async () => {
    const base = v1 + '/workspaces/' + workspaceId + '/workflows';
    const auth = { Authorization: 'Bearer ' + owner.token };
    const node = (id: string, name: string, message: string) => ({
      id,
      type: 'logMessage',
      typeVersion: 1,
      name,
      position: { x: 0, y: 0 },
      config: { level: 'info', message },
      credentials: {},
      settings: {},
    });
    const draft = {
      schemaVersion: 1,
      nodes: [node('a', 'First', '{{ $node["Second"].output }}'), node('b', 'Second', 'hi')],
      edges: [
        { id: 'e1', source: 'a', sourceHandle: 'main', target: 'b', targetHandle: 'main' },
        { id: 'e2', source: 'a', sourceHandle: 'main', target: 'b', targetHandle: 'main' },
      ],
    };

    // Incomplete drafts save, with structural problems returned as warnings.
    const created = await request(server())
      .post(base)
      .set(auth)
      .send({ name: 'Broken', graph: draft })
      .expect(201);
    expect(created.body.meta.warnings.map((w: { code: string }) => w.code)).toEqual([
      'DUPLICATE_EDGE',
    ]);
    const id = created.body.data.id as string;

    const validated = await request(server())
      .post(base + '/' + id + '/validate')
      .auth(viewer.token, { type: 'bearer' })
      .expect(200);
    expect(validated.body.data.valid).toBe(false);
    const codes = validated.body.data.issues.map((issue: { code: string }) => issue.code);
    expect(codes).toEqual(['DUPLICATE_EDGE', 'NO_TRIGGER', 'EXPRESSION_REFERENCE']);

    const rejected = await request(server())
      .post(base + '/' + id + '/publish')
      .set(auth)
      .send({ expectedRevision: 1 })
      .expect(422);
    expect(rejected.body.error.code).toBe('WORKFLOW_INVALID');
    expect(rejected.body.error.details.issues).toEqual(validated.body.data.issues);

    // A corrupt graph is refused even as a draft.
    const corrupt = await request(server())
      .patch(base + '/' + id)
      .set(auth)
      .send({ expectedRevision: 1, graph: { ...draft, nodes: [draft.nodes[0]] } })
      .expect(422);
    expect(corrupt.body.error.details.issues[0].code).toBe('INVALID_EDGE');
  });
});
