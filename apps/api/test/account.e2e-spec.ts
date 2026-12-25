import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Storage } from '@nestjs/storage';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import {
  AppleRevocationTransientError,
  AppleTokenRevoker,
} from '../src/modules/account/apple-token.revoker.js';
import { AppleIdTokenVerifier } from '../src/modules/tenant-auth/apple-id-token.verifier.js';

const TABLES = [
  'public.audit_events',
  'public.ai_usage_events',
  'public.ai_usage_counters',
  'public.ai_features',
  'public.ai_providers',
  'public.sample_items',
  'public.files',
  'public.memberships',
  'public.user_identities',
  'public.users',
  'public.tenants',
  'public.platform_admins',
  'public.refresh_tokens',
  'nest_outbox.messages',
  'nest_outbox.inbox',
  'nest_outbox.dead_letters',
];
const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'correct horse battery';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');

interface SignedIn {
  userId: string;
  accessToken: string;
  refreshToken: string;
}

describe('account export and deletion (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let tokenService: TokenService;
  let adminToken: string;
  let storage: Storage;

  const http = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const disk = () => storage.disk();

  const signIn = async (sub: string): Promise<SignedIn> => {
    const inserted = await pool.query('INSERT INTO users (display_name) VALUES ($1) RETURNING id', [sub]);
    const userId = inserted.rows[0].id as string;
    await pool.query(
      "INSERT INTO user_identities (user_id, provider, provider_subject, email) VALUES ($1, 'apple', $2, $3)",
      [userId, sub, `${sub}@example.com`],
    );
    const pair = await tokenService.issue(userId, { method: 'apple' });
    return { userId, accessToken: pair.accessToken, refreshToken: pair.refreshToken };
  };

  const createTenant = async (accessToken: string, name: string): Promise<string> => {
    const res = await http().post('/api/v1/tenants').set(bearer(accessToken)).send({ name });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const addMember = async (
    tenantId: string,
    userId: string,
    role: 'owner' | 'admin' | 'member',
  ): Promise<void> => {
    await pool.query('INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1, $2, $3)', [
      tenantId,
      userId,
      role,
    ]);
  };

  const uploadFile = (token: string, tenantId: string, purpose: string) =>
    http()
      .post(`/api/v1/tenants/${tenantId}/files`)
      .set(bearer(token))
      .field('purpose', purpose)
      .attach('file', PNG, { filename: 'upload.png', contentType: 'image/png' });

  const uploadAvatar = (token: string) =>
    http()
      .post('/api/v1/users/me/avatar')
      .set(bearer(token))
      .attach('file', PNG, { filename: 'avatar.png', contentType: 'image/png' });

  const fetchUrl = (url: string) => {
    const parsed = new URL(url);
    return http().get(parsed.pathname + parsed.search);
  };

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    await migrate(drizzle(pool), { migrationsFolder: resolve(process.cwd(), 'drizzle') });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppleIdTokenVerifier)
      .useValue({
        verify: vi.fn(async (token: string) => ({ sub: token, email: `${token}@example.com` })),
      })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    tokenService = app.get(TokenService);
    storage = app.get(Storage);
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
    const passwordHash = await new PasswordHasher().hash(ADMIN_PASSWORD);
    await pool.query('INSERT INTO platform_admins (email, password_hash, display_name) VALUES ($1, $2, $3)', [
      ADMIN_EMAIL,
      passwordHash,
      'Admin',
    ]);
    const signInRes = await http()
      .post('/api/v1/admin/auth/sign-in')
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(signInRes.status).toBe(200);
    adminToken = signInRes.body.accessToken;
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('exports profile, identities, memberships, usage, files with working download URLs and business rows', async () => {
    const owner = await signIn('apple-sub-export');
    const tenantId = await createTenant(owner.accessToken, 'My Hospital');
    const uploaded = await uploadFile(owner.accessToken, tenantId, 'medical_visit');
    expect(uploaded.status).toBe(201);
    const item = await http()
      .post(`/api/v1/tenants/${tenantId}/sample-items`)
      .set(bearer(owner.accessToken))
      .send({ title: 'Visit note', content: 'Follow up next week' });
    expect(item.status).toBe(201);

    // Another tenant where the caller is only a member must not leak into tenant data sections.
    const stranger = await signIn('apple-sub-export-stranger');
    const strangerTenantId = await createTenant(stranger.accessToken, 'Stranger Tenant');

    expect((await http().get('/api/v1/users/me/export')).status).toBe(401);
    expect((await http().get('/api/v1/users/me/export').set(bearer(adminToken))).status).toBe(401);

    const res = await http().get('/api/v1/users/me/export').set(bearer(owner.accessToken));
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="account-export.json"');
    expect(res.body.exportedAt).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({
      id: owner.userId,
      displayName: 'apple-sub-export',
      avatarUrl: null,
    });
    expect(res.body.identities).toEqual([
      { provider: 'apple', email: 'apple-sub-export@example.com', createdAt: expect.any(String) },
    ]);
    expect(res.body.memberships).toEqual([
      {
        tenantId,
        tenantName: 'My Hospital',
        role: 'owner',
        status: 'active',
        joinedAt: expect.any(String),
      },
    ]);
    expect(JSON.stringify(res.body)).not.toContain(strangerTenantId);

    expect(res.body.tenants).toHaveLength(1);
    const exported = res.body.tenants[0];
    expect(exported).toMatchObject({ id: tenantId, name: 'My Hospital', plan: 'free', role: 'owner' });
    expect(exported.usage.plan).toBe('free');
    expect(exported.usage.storage).toMatchObject({ usedBytes: PNG.length });
    expect(exported.usage.ai).toMatchObject({ tokens: 0, calls: 0, limitTokens: 50_000, limitCalls: 200 });
    expect(exported.files).toHaveLength(1);
    expect(exported.files[0]).toMatchObject({
      id: uploaded.body.id,
      purpose: 'medical_visit',
      contentType: 'image/png',
      sizeBytes: PNG.length,
      visibility: 'private',
      downloadUrlExpiresAt: expect.any(String),
    });
    expect(exported.files[0].downloadUrl).toContain('/api/v1/files/content?');
    const downloaded = await fetchUrl(exported.files[0].downloadUrl);
    expect(downloaded.status).toBe(200);
    expect(Buffer.from(downloaded.body)).toEqual(PNG);
    expect(exported.business.sampleItems).toEqual([
      {
        id: item.body.id,
        title: 'Visit note',
        content: 'Follow up next week',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    ]);
  });

  it('refuses deletion while the caller is the last active owner of a shared tenant, then lets them leave once another owner is promoted', async () => {
    const owner = await signIn('apple-sub-shared-owner');
    const successor = await signIn('apple-sub-shared-successor');
    const tenantId = await createTenant(owner.accessToken, 'Danna Store');
    await addMember(tenantId, successor.userId, 'member');
    const uploaded = await uploadFile(owner.accessToken, tenantId, 'clothing');
    expect(uploaded.status).toBe(201);

    const blocked = await http().delete('/api/v1/users/me').set(bearer(owner.accessToken));
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({
      statusCode: 409,
      message: 'Transfer ownership of shared tenants before deleting your account',
      code: 'TENANT_TRANSFER_REQUIRED',
      resource: tenantId,
    });
    // Nothing changed: account, tenant, membership, file and token still work.
    expect((await http().get('/api/v1/tenant/auth/me').set(bearer(owner.accessToken))).status).toBe(200);
    expect(
      (await http().get(`/api/v1/tenants/${tenantId}/files`).set(bearer(owner.accessToken))).status,
    ).toBe(200);
    expect((await pool.query('SELECT 1 FROM tenants WHERE id = $1', [tenantId])).rowCount).toBe(1);
    expect((await pool.query('SELECT 1 FROM users WHERE id = $1', [owner.userId])).rowCount).toBe(1);

    // Promote the successor to owner through the members API, then the old owner can leave.
    const promoted = await http()
      .patch(`/api/v1/tenants/${tenantId}/members/${successor.userId}`)
      .set(bearer(owner.accessToken))
      .send({ role: 'owner' });
    expect(promoted.status).toBe(200);

    const deleted = await http().delete('/api/v1/users/me').set(bearer(owner.accessToken));
    expect(deleted.status).toBe(204);

    // Account + identity are gone, tokens are dead (access + refresh).
    expect((await pool.query('SELECT 1 FROM users WHERE id = $1', [owner.userId])).rowCount).toBe(0);
    expect(
      (await pool.query('SELECT 1 FROM user_identities WHERE user_id = $1', [owner.userId])).rowCount,
    ).toBe(0);
    expect((await http().get('/api/v1/tenant/auth/me').set(bearer(owner.accessToken))).status).toBe(401);
    expect(
      (await http().post('/api/v1/tenant/auth/token/refresh').send({ refreshToken: owner.refreshToken }))
        .status,
    ).toBe(401);

    // Shared tenant survives for the new owner; the file stays (uploader cleared by FK).
    expect((await pool.query('SELECT 1 FROM tenants WHERE id = $1', [tenantId])).rowCount).toBe(1);
    const fileRow = await pool.query('SELECT uploaded_by FROM files WHERE id = $1', [uploaded.body.id]);
    expect(fileRow.rows[0].uploaded_by).toBeNull();
    expect(
      await disk().exists(
        (await pool.query('SELECT key FROM files WHERE id = $1', [uploaded.body.id])).rows[0].key,
      ),
    ).toBe(true);
    const successorFiles = await http()
      .get(`/api/v1/tenants/${tenantId}/files`)
      .set(bearer(successor.accessToken));
    expect(successorFiles.status).toBe(200);
    expect(successorFiles.body.data).toHaveLength(1);
    const members = await http()
      .get(`/api/v1/tenants/${tenantId}/members`)
      .set(bearer(successor.accessToken));
    expect(members.status).toBe(200);
    expect(
      members.body.map((member: { userId: string; role: string }) => [member.userId, member.role]),
    ).toEqual([[successor.userId, 'owner']]);
    const auditRows = await pool.query(
      "SELECT action, actor_id, data FROM audit_events WHERE tenant_id = $1 AND action = 'member.account_deleted'",
      [tenantId],
    );
    expect(auditRows.rowCount).toBe(1);
    expect(auditRows.rows[0]).toMatchObject({
      actor_id: owner.userId,
      data: { role: 'owner', remainingOwners: 1 },
    });
  });

  it('dissolves a personal tenant, cleans file and avatar objects through the outbox, and allows a fresh sign-up', async () => {
    const owner = await signIn('apple-sub-personal');
    const tenantId = await createTenant(owner.accessToken, 'Personal');
    const uploaded = await uploadFile(owner.accessToken, tenantId, 'medical_visit');
    expect(uploaded.status).toBe(201);
    const item = await http()
      .post(`/api/v1/tenants/${tenantId}/sample-items`)
      .set(bearer(owner.accessToken))
      .send({ title: 'Old note' });
    expect(item.status).toBe(201);
    const avatar = await uploadAvatar(owner.accessToken);
    expect(avatar.status).toBe(200);
    expect(avatar.body.avatarKey).toEqual(expect.any(String));

    const fileKey = (await pool.query('SELECT key FROM files WHERE tenant_id = $1', [tenantId])).rows[0]
      .key as string;
    const avatarKey = avatar.body.avatarKey as string;
    expect(await disk().exists(fileKey)).toBe(true);
    expect(await disk().exists(avatarKey)).toBe(true);

    const badBody = await http()
      .delete('/api/v1/users/me')
      .set(bearer(owner.accessToken))
      .send({ authorizationCode: '' });
    expect(badBody.status).toBe(422);
    expect((await pool.query('SELECT 1 FROM users WHERE id = $1', [owner.userId])).rowCount).toBe(1);

    const deleted = await http()
      .delete('/api/v1/users/me')
      .set(bearer(owner.accessToken))
      .send({ authorizationCode: 'apple-auth-code' });
    expect(deleted.status).toBe(204);

    for (const table of [
      'users',
      'user_identities',
      'tenants',
      'memberships',
      'files',
      'sample_items',
      'audit_events',
      'tenant_usage',
    ]) {
      const result = await pool.query(`SELECT count(*)::int AS count FROM ${table}`);
      expect(result.rows[0].count, table).toBe(0);
    }
    expect(
      (await http().post('/api/v1/tenant/auth/token/refresh').send({ refreshToken: owner.refreshToken }))
        .status,
    ).toBe(401);
    expect((await http().get('/api/v1/tenant/auth/me').set(bearer(owner.accessToken))).status).toBe(401);

    // Outbox consumers remove the stored objects asynchronously.
    await vi.waitFor(
      async () => {
        expect(await disk().exists(fileKey)).toBe(false);
        expect(await disk().exists(avatarKey)).toBe(false);
      },
      { timeout: 10_000 },
    );

    // Signing in again with the same Apple subject creates a brand new account without any tenant.
    const again = await http()
      .post('/api/v1/tenant/auth/apple')
      .send({ identityToken: 'apple-sub-personal', displayName: 'Returning' });
    expect(again.status).toBe(200);
    expect(again.body.user.id).not.toBe(owner.userId);
    const tenants = await http().get('/api/v1/tenants').set(bearer(again.body.accessToken));
    expect(tenants.status).toBe(200);
    expect(tenants.body).toEqual([]);
  });

  it('never blocks account deletion on Apple revocation failures and queues transient retries', async () => {
    const revoker = app.get(AppleTokenRevoker);
    const configured = vi.spyOn(revoker, 'isConfigured').mockReturnValue(true);
    const revoke = vi
      .spyOn(revoker, 'revokeAuthorizationCode')
      .mockResolvedValue('already_revoked' as never);
    const retry = vi.spyOn(revoker, 'retryRevokeCredential').mockResolvedValue('revoked' as never);
    const userExists = async (userId: string) =>
      (await pool.query('SELECT 1 FROM users WHERE id = $1', [userId])).rowCount === 1;

    try {
      // Missing authorization code: deletion proceeds and no Apple call is attempted.
      const noCode = await signIn('apple-sub-revocation-no-code');
      const missingCode = await http().delete('/api/v1/users/me').set(bearer(noCode.accessToken));
      expect(missingCode.status).toBe(204);
      expect(await userExists(noCode.userId)).toBe(false);
      expect(revoke).not.toHaveBeenCalled();

      // Already revoked/expired code is treated as success.
      const already = await signIn('apple-sub-revocation-already');
      const alreadyDeleted = await http()
        .delete('/api/v1/users/me')
        .set(bearer(already.accessToken))
        .send({ authorizationCode: 'expired-code' });
      expect(alreadyDeleted.status).toBe(204);
      expect(revoke).toHaveBeenCalledWith('expired-code');
      expect(await userExists(already.userId)).toBe(false);

      // Transient failure: account is still deleted and the encrypted credential is retried
      // asynchronously through the outbox.
      const transientUser = await signIn('apple-sub-revocation-transient');
      revoke.mockRejectedValueOnce(
        new AppleRevocationTransientError('apple 503', {
          kind: 'refresh_token',
          value: 'apple-refresh-secret',
        }),
      );
      const transientDeleted = await http()
        .delete('/api/v1/users/me')
        .set(bearer(transientUser.accessToken))
        .send({ authorizationCode: 'apple-code-transient' });
      expect(transientDeleted.status).toBe(204);
      expect(await userExists(transientUser.userId)).toBe(false);
      await vi.waitFor(
        () =>
          expect(retry).toHaveBeenCalledWith({
            kind: 'refresh_token',
            value: 'apple-refresh-secret',
          }),
        { timeout: 10_000 },
      );

      // The outbox payload never stores the raw credential.
      const messages = await pool.query(
        "SELECT payload::text AS payload FROM nest_outbox.messages WHERE topic = 'apple.revocation.retry'",
      );
      for (const row of messages.rows as { payload: string }[]) {
        expect(row.payload).not.toContain('apple-refresh-secret');
        expect(row.payload).not.toContain('apple-code-transient');
      }

      // A permanent Apple error (e.g. invalid_client) also must not prevent deletion.
      const permanentUser = await signIn('apple-sub-revocation-permanent');
      revoke.mockRejectedValueOnce(new Error('Apple token exchange failed (status=400, error=invalid_client)'));
      const permanentDeleted = await http()
        .delete('/api/v1/users/me')
        .set(bearer(permanentUser.accessToken))
        .send({ authorizationCode: 'apple-code-permanent' });
      expect(permanentDeleted.status).toBe(204);
      expect(await userExists(permanentUser.userId)).toBe(false);
    } finally {
      configured.mockRestore();
      revoke.mockRestore();
      retry.mockRestore();
    }
  });

  it('lets a non-owner member leave a shared tenant while keeping the owner and tenant data intact', async () => {
    const owner = await signIn('apple-sub-team-owner');
    const member = await signIn('apple-sub-team-member');
    const tenantId = await createTenant(owner.accessToken, 'Team Store');
    await addMember(tenantId, member.userId, 'member');
    const uploaded = await uploadFile(owner.accessToken, tenantId, 'clothing');
    expect(uploaded.status).toBe(201);
    const key = (await pool.query('SELECT key FROM files WHERE id = $1', [uploaded.body.id])).rows[0]
      .key as string;

    const deleted = await http().delete('/api/v1/users/me').set(bearer(member.accessToken));
    expect(deleted.status).toBe(204);
    expect((await pool.query('SELECT 1 FROM users WHERE id = $1', [member.userId])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM tenants WHERE id = $1', [tenantId])).rowCount).toBe(1);
    expect((await pool.query('SELECT 1 FROM files WHERE id = $1', [uploaded.body.id])).rowCount).toBe(1);
    expect(await disk().exists(key)).toBe(true);
    const audit = await pool.query(
      "SELECT actor_id, data FROM audit_events WHERE tenant_id = $1 AND action = 'member.account_deleted'",
      [tenantId],
    );
    expect(audit.rows[0]).toEqual({ actor_id: member.userId, data: { role: 'member' } });
    const members = await http().get(`/api/v1/tenants/${tenantId}/members`).set(bearer(owner.accessToken));
    expect(members.status).toBe(200);
    expect(members.body.map((entry: { userId: string }) => entry.userId)).toEqual([owner.userId]);
  });
});
