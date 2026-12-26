import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import {
  adminAuditLogsResponseSchema,
  adminEventsOverviewSchema,
  adminFilesResponseSchema,
} from '@starter/contracts';
import { AppleIdTokenVerifier } from '../src/modules/tenant-auth/apple-id-token.verifier.js';

const TABLES = [
  'public.audit_events',
  'public.files',
  'public.tenant_usage',
  'public.tenant_quota_overrides',
  'public.ai_usage_counters',
  'public.sample_items',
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

describe('Admin insights: files, audit logs and outbox events (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let tokenService: TokenService;
  let adminToken: string;
  let adminId: string;

  const http = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  const signIn = async (sub: string): Promise<{ userId: string; accessToken: string }> => {
    const inserted = await pool.query('INSERT INTO users (display_name) VALUES ($1) RETURNING id', [sub]);
    const userId = inserted.rows[0].id as string;
    const pair = await tokenService.issue(userId, { method: 'apple' });
    return { userId, accessToken: pair.accessToken };
  };

  const createTenant = async (accessToken: string, name: string): Promise<string> => {
    const res = await http().post('/api/v1/tenants').set(bearer(accessToken)).send({ name });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const insertTenant = async (name: string, slug: string): Promise<string> => {
    const res = await pool.query('INSERT INTO tenants (name, slug) VALUES ($1, $2) RETURNING id', [name, slug]);
    return res.rows[0].id as string;
  };

  const insertFile = async (input: {
    tenantId: string;
    name: string;
    sizeBytes: number;
    uploadedBy?: string | null;
    visibility?: 'private' | 'public';
    status?: 'active' | 'deleted';
    purpose?: string;
    createdAt: string;
  }) => {
    const res = await pool.query(
      `INSERT INTO files (tenant_id, uploaded_by, key, size_bytes, content_type, sha256, purpose, visibility, status, created_at, deleted_at)
       VALUES ($1, $2, $3, $4, 'image/png', 'abc123', $5, $6, $7, $8, $9) RETURNING id`,
      [
        input.tenantId,
        input.uploadedBy ?? null,
        `tenants/${input.tenantId}/${input.visibility ?? 'private'}/${input.name}`,
        input.sizeBytes,
        input.purpose ?? 'avatar',
        input.visibility ?? 'private',
        input.status ?? 'active',
        input.createdAt,
        input.status === 'deleted' ? '2026-12-01T10:00:00.000Z' : null,
      ],
    );
    return res.rows[0].id as string;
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
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
    const passwordHash = await new PasswordHasher().hash(ADMIN_PASSWORD);
    const inserted = await pool.query(
      'INSERT INTO platform_admins (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id',
      [ADMIN_EMAIL, passwordHash, 'Admin'],
    );
    adminId = inserted.rows[0].id as string;
    const res = await http()
      .post('/api/v1/admin/auth/sign-in')
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.status).toBe(200);
    adminToken = res.body.accessToken;
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('rejects unauthenticated and tenant tokens', async () => {
    const user = await signIn('apple-sub-insights-auth');
    const endpoints = ['/api/v1/admin/files', '/api/v1/admin/audit-logs', '/api/v1/admin/events'];
    for (const endpoint of endpoints) {
      expect((await http().get(endpoint)).status).toBe(401);
      expect((await http().get(endpoint).set(bearer(user.accessToken))).status).toBe(401);
      expect((await http().get(endpoint).set(bearer(adminToken))).status).toBe(200);
    }
  });

  it('lists files across tenants with filters, pagination and summary', async () => {
    const tenantA = await insertTenant('Alpha Studio', 'alpha-studio');
    const tenantB = await insertTenant('Beta Shop', 'beta-shop');
    const uploader = await signIn('apple-sub-uploader');
    await insertFile({
      tenantId: tenantA,
      name: 'a1.png',
      sizeBytes: 100,
      uploadedBy: uploader.userId,
      visibility: 'public',
      createdAt: '2026-12-20T10:00:00.000Z',
    });
    await insertFile({
      tenantId: tenantA,
      name: 'a2.png',
      sizeBytes: 200,
      createdAt: '2026-12-21T10:00:00.000Z',
    });
    await insertFile({
      tenantId: tenantB,
      name: 'b1.png',
      sizeBytes: 50,
      status: 'deleted',
      createdAt: '2026-12-22T10:00:00.000Z',
    });

    const all = await http().get('/api/v1/admin/files').set(bearer(adminToken));
    expect(all.status).toBe(200);
    const body = adminFilesResponseSchema.parse(all.body);
    expect(body.total).toBe(3);
    expect(body.page).toBe(1);
    expect(body.hasNextPage).toBe(false);
    expect(body.summary).toEqual({
      activeCount: 2,
      activeBytes: 300,
      deletedCount: 1,
      tenantsWithActiveFiles: 1,
    });
    // Newest first.
    expect(body.data.map((f) => f.tenantName)).toEqual(['Beta Shop', 'Alpha Studio', 'Alpha Studio']);
    expect(body.data[2]).toMatchObject({
      uploadedBy: uploader.userId,
      uploaderName: 'apple-sub-uploader',
      visibility: 'public',
      purpose: 'avatar',
      contentType: 'image/png',
      sizeBytes: 100,
      deletedAt: null,
    });
    expect(body.data[0].deletedAt).toBe('2026-12-01T10:00:00.000Z');

    const filtered = await http()
      .get('/api/v1/admin/files?search=alpha&status=active&visibility=private')
      .set(bearer(adminToken));
    expect(filtered.status).toBe(200);
    const filteredBody = adminFilesResponseSchema.parse(filtered.body);
    expect(filteredBody.total).toBe(1);
    expect(filteredBody.data[0].sizeBytes).toBe(200);
    // Summary is global, not scoped by the filter.
    expect(filteredBody.summary.activeCount).toBe(2);

    const byTenant = await http()
      .get(`/api/v1/admin/files?tenantId=${tenantA}&limit=1&page=2`)
      .set(bearer(adminToken));
    const pageBody = adminFilesResponseSchema.parse(byTenant.body);
    expect(pageBody.total).toBe(2);
    expect(pageBody.data).toHaveLength(1);
    expect(pageBody.hasNextPage).toBe(false);

    const firstPage = await http()
      .get(`/api/v1/admin/files?tenantId=${tenantA}&limit=1&page=1`)
      .set(bearer(adminToken));
    expect(adminFilesResponseSchema.parse(firstPage.body).hasNextPage).toBe(true);

    const invalid = await http().get('/api/v1/admin/files?limit=500').set(bearer(adminToken));
    expect(invalid.status).toBe(400);
  });

  it('lists audit logs with tenant names, action and actor filters', async () => {
    const ownerA = await signIn('apple-sub-owner-a');
    const ownerB = await signIn('apple-sub-owner-b');
    const tenantA = await createTenant(ownerA.accessToken, 'Owner A Tenant');
    await createTenant(ownerB.accessToken, 'Owner B Tenant');
    await pool.query(
      `INSERT INTO audit_events (tenant_id, actor_id, actor_type, action, data)
       VALUES ($1, $2, 'platform_admin', 'tenant.plan_changed', $3)`,
      [tenantA, adminId, JSON.stringify({ from: 'free', to: 'pro' })],
    );

    const all = await http().get('/api/v1/admin/audit-logs').set(bearer(adminToken));
    expect(all.status).toBe(200);
    const body = adminAuditLogsResponseSchema.parse(all.body);
    expect(body.total).toBe(3);
    expect(body.data.map((event) => event.action).sort()).toEqual([
      'tenant.created',
      'tenant.created',
      'tenant.plan_changed',
    ]);
    const planEvent = body.data.find((event) => event.action === 'tenant.plan_changed');
    expect(planEvent).toMatchObject({
      tenantId: tenantA,
      tenantName: 'Owner A Tenant',
      actorType: 'platform_admin',
      actorId: adminId,
      data: { from: 'free', to: 'pro' },
    });

    const onlyCreated = await http()
      .get('/api/v1/admin/audit-logs?action=tenant.created')
      .set(bearer(adminToken));
    expect(adminAuditLogsResponseSchema.parse(onlyCreated.body).total).toBe(2);

    const onlyAdmin = await http()
      .get('/api/v1/admin/audit-logs?actorType=platform_admin')
      .set(bearer(adminToken));
    const adminBody = adminAuditLogsResponseSchema.parse(onlyAdmin.body);
    expect(adminBody.total).toBe(1);
    expect(adminBody.data[0].actorType).toBe('platform_admin');

    const onlyTenant = await http()
      .get(`/api/v1/admin/audit-logs?tenantId=${tenantA}`)
      .set(bearer(adminToken));
    expect(adminAuditLogsResponseSchema.parse(onlyTenant.body).total).toBe(2);

    const paged = await http()
      .get('/api/v1/admin/audit-logs?limit=2&page=2')
      .set(bearer(adminToken));
    const pagedBody = adminAuditLogsResponseSchema.parse(paged.body);
    expect(pagedBody.data).toHaveLength(1);
    expect(pagedBody.hasNextPage).toBe(false);
  });

  it('summarizes outbox pending messages, retries, dead letters and inbox', async () => {
    const now = Date.now();
    const insertMessage = async (id: string, topic: string, attempts: number, lastError: string | null) => {
      await pool.query(
        `INSERT INTO nest_outbox.messages (id, topic, payload, headers, key, created_at, available_at, attempts, last_error, history)
         VALUES ($1, $2, '{}'::jsonb, '{}'::jsonb, $3, $4, $4, $5, $6, '[]'::jsonb)`,
        [id, topic, `key-${id}`, now, attempts, lastError],
      );
    };
    await insertMessage('msg-1', 'file.deleted', 0, null);
    await insertMessage('msg-2', 'user.objects.deleted', 2, 'disk unavailable');
    await pool.query(
      `INSERT INTO nest_outbox.dead_letters (id, seq, topic, payload, headers, key, created_at, attempts, last_error, history, reason, failed_at)
       VALUES ('dead-1', 99, 'file.deleted', '{}'::jsonb, '{}'::jsonb, 'key-dead', $1, 5, 'boom', '[]'::jsonb, 'max_attempts', $2)`,
      [now - 5000, now - 1000],
    );
    await pool.query(
      `INSERT INTO nest_outbox.inbox (consumer, message_id, processed_at)
       VALUES ('files-object-cleanup', 'done-1', $1), ('files-object-cleanup', 'done-2', $1)`,
      [now],
    );

    const res = await http().get('/api/v1/admin/events?limit=1').set(bearer(adminToken));
    expect(res.status).toBe(200);
    const body = adminEventsOverviewSchema.parse(res.body);
    expect(body.summary).toEqual({
      pendingMessages: 2,
      retryingMessages: 1,
      deadLetters: 1,
      inboxProcessed: 2,
    });
    expect(body.pending).toHaveLength(1);
    expect(body.pending[0]).toMatchObject({
      id: 'msg-2',
      topic: 'user.objects.deleted',
      key: 'key-msg-2',
      attempts: 2,
      lastError: 'disk unavailable',
    });
    expect(body.pending[0].createdAt).toBe(new Date(now).toISOString());
    expect(body.deadLetters).toHaveLength(1);
    expect(body.deadLetters[0]).toMatchObject({
      id: 'dead-1',
      topic: 'file.deleted',
      attempts: 5,
      reason: 'max_attempts',
      lastError: 'boom',
    });
    expect(body.deadLetters[0].failedAt).toBe(new Date(now - 1000).toISOString());

    const invalid = await http().get('/api/v1/admin/events?limit=0').set(bearer(adminToken));
    expect(invalid.status).toBe(400);
  });
});
