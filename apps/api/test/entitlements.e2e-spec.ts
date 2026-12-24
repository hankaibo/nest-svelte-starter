import { resolve } from 'node:path';
import { ForbiddenException, type INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { PLAN_LIMITS } from '@starter/contracts';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { EntitlementService } from '../src/modules/entitlements/entitlement.service.js';
import { AppleIdTokenVerifier } from '../src/modules/tenant-auth/apple-id-token.verifier.js';

const TABLES = [
  'public.audit_events',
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

interface SignedIn {
  userId: string;
  accessToken: string;
}

const quotaError = async (promise: Promise<unknown>, resource: string) => {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ForbiddenException);
  expect((error as ForbiddenException).getResponse()).toMatchObject({
    statusCode: 403,
    code: 'QUOTA_EXCEEDED',
    resource,
  });
};

describe('tenant entitlements and quota (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let adminToken: string;
  let adminId: string;

  const http = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  const signIn = async (sub: string): Promise<SignedIn> => {
    const res = await http().post('/api/v1/tenant/auth/apple').send({ identityToken: sub });
    expect(res.status).toBe(200);
    return { userId: res.body.user.id, accessToken: res.body.accessToken };
  };

  const createTenant = async (token: string, name: string): Promise<string> => {
    const res = await http().post('/api/v1/tenants').set(bearer(token)).send({ name });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const setUsage = async (tenantId: string, storageBytes: number, month: string, tokens: number, calls: number) => {
    await pool.query(
      `INSERT INTO tenant_usage (tenant_id, storage_bytes) VALUES ($1, $2)
       ON CONFLICT (tenant_id) DO UPDATE SET storage_bytes = EXCLUDED.storage_bytes`,
      [tenantId, storageBytes],
    );
    await pool.query(
      `INSERT INTO ai_usage_counters (tenant_id, period, feature, calls, input_tokens, output_tokens, total_tokens)
       VALUES ($1, $2, '*', $3, $4, $5, $6)
       ON CONFLICT (tenant_id, period, feature) DO UPDATE SET
         calls = EXCLUDED.calls, input_tokens = EXCLUDED.input_tokens,
         output_tokens = EXCLUDED.output_tokens, total_tokens = EXCLUDED.total_tokens`,
      [tenantId, month, calls, Math.max(0, tokens - 3), Math.min(3, tokens), tokens],
    );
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
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
    const passwordHash = await new PasswordHasher().hash(ADMIN_PASSWORD);
    await pool.query(
      'INSERT INTO platform_admins (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id',
      [ADMIN_EMAIL, passwordHash, 'Admin'],
    ).then((res) => {
      adminId = res.rows[0].id as string;
    });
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

  it('exposes built-in plans and the usage endpoint for members and admins', async () => {
    const owner = await signIn('apple-sub-ent-usage');
    const tenantId = await createTenant(owner.accessToken, 'Danna Entitlements');
    const outsider = await signIn('apple-sub-ent-outsider');

    // Tenant members read their own usage; outsiders get the TenantGuard 404; anonymous gets 401.
    expect((await http().get(`/api/v1/tenants/${tenantId}/usage`)).status).toBe(401);
    expect(
      (await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer(outsider.accessToken))).status,
    ).toBe(404);
    expect(
      (await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer('not-a-tenant-token'))).status,
    ).toBe(401);

    const usage = await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer(owner.accessToken));
    expect(usage.status).toBe(200);
    expect(usage.body.plan).toBe('free');
    expect(usage.body.storage).toEqual({ usedBytes: 0, limitBytes: PLAN_LIMITS.free.storageBytes });
    expect(usage.body.ai).toMatchObject({
      tokens: 0,
      calls: 0,
      limitTokens: PLAN_LIMITS.free.aiMonthlyTokens,
      limitCalls: PLAN_LIMITS.free.aiMonthlyCalls,
    });
    expect(usage.body.ai.month).toMatch(/^\d{4}-\d{2}$/);
    expect(Number.isNaN(Date.parse(usage.body.periodEnd))).toBe(false);

    // Admin domain: plans list, effective entitlements, usage.
    expect((await http().get('/api/v1/admin/plans')).status).toBe(401);
    expect((await http().get('/api/v1/admin/plans').set(bearer(owner.accessToken))).status).toBe(401);

    const plans = await http().get('/api/v1/admin/plans').set(bearer(adminToken));
    expect(plans.status).toBe(200);
    expect((plans.body as { code: string }[]).map((plan) => plan.code)).toEqual(['free', 'pro', 'max']);
    expect(plans.body[0]).toMatchObject({ code: 'free', name: '免费版', limits: PLAN_LIMITS.free, active: true });
    expect(plans.body[2].limits.storesMax).toBeNull();

    const entitlements = await http()
      .get(`/api/v1/admin/tenants/${tenantId}/entitlements`)
      .set(bearer(adminToken));
    expect(entitlements.status).toBe(200);
    expect(entitlements.body).toEqual({ plan: 'free', limits: PLAN_LIMITS.free, overrides: [] });

    const adminUsage = await http().get(`/api/v1/admin/tenants/${tenantId}/usage`).set(bearer(adminToken));
    expect(adminUsage.status).toBe(200);
    expect(adminUsage.body).toEqual(usage.body);

    const unknown = await http()
      .get('/api/v1/admin/tenants/00000000-0000-4000-8000-000000000000/entitlements')
      .set(bearer(adminToken));
    expect(unknown.status).toBe(404);
  });

  it('changes plans, replaces overrides and audits admin changes', async () => {
    const owner = await signIn('apple-sub-ent-plan');
    const tenantId = await createTenant(owner.accessToken, 'Danna Plan');

    expect(
      (await http().put(`/api/v1/admin/tenants/${tenantId}/plan`).send({ plan: 'pro' })).status,
    ).toBe(401);
    expect(
      (
        await http()
          .put(`/api/v1/admin/tenants/${tenantId}/plan`)
          .set(bearer(owner.accessToken))
          .send({ plan: 'pro' })
      ).status,
    ).toBe(401);

    const changed = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/plan`)
      .set(bearer(adminToken))
      .send({ plan: 'pro' });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ id: tenantId, plan: 'pro' });

    // Same plan is an idempotent no-op: no extra audit row.
    const noop = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/plan`)
      .set(bearer(adminToken))
      .send({ plan: 'pro' });
    expect(noop.status).toBe(200);

    const unknownPlan = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/plan`)
      .set(bearer(adminToken))
      .send({ plan: 'enterprise' });
    expect(unknownPlan.status).toBe(422);
    expect(unknownPlan.body.errors).toEqual({ plan: 'Unknown or inactive plan' });

    const emptyPlan = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/plan`)
      .set(bearer(adminToken))
      .send({ plan: '' });
    expect(emptyPlan.status).toBe(422);

    const missingTenant = await http()
      .put('/api/v1/admin/tenants/00000000-0000-4000-8000-000000000000/plan')
      .set(bearer(adminToken))
      .send({ plan: 'pro' });
    expect(missingTenant.status).toBe(404);

    const usage = await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer(owner.accessToken));
    expect(usage.body.plan).toBe('pro');
    expect(usage.body.storage.limitBytes).toBe(PLAN_LIMITS.pro.storageBytes);
    expect(usage.body.ai.limitTokens).toBe(PLAN_LIMITS.pro.aiMonthlyTokens);
    expect(usage.body.ai.limitCalls).toBe(PLAN_LIMITS.pro.aiMonthlyCalls);

    const replaced = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({
        overrides: [
          { key: 'storageBytes', value: 1000, note: 'beta storage' },
          { key: 'storesMax', value: 9 },
        ],
      });
    expect(replaced.status).toBe(200);
    expect(replaced.body.plan).toBe('pro');
    expect(replaced.body.limits).toEqual({ ...PLAN_LIMITS.pro, storageBytes: 1000, storesMax: 9 });
    expect(replaced.body.overrides).toEqual([
      { key: 'storageBytes', value: 1000, note: 'beta storage', expiresAt: null },
      { key: 'storesMax', value: 9, note: null, expiresAt: null },
    ]);

    // PUT replaces the whole list: dropping storesMax restores the plan default, and [] clears everything.
    const second = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({ overrides: [{ key: 'storageBytes', value: 2000 }] });
    expect(second.body.limits).toMatchObject({ storageBytes: 2000, storesMax: PLAN_LIMITS.pro.storesMax });
    expect(second.body.overrides).toHaveLength(1);

    const cleared = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({ overrides: [] });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toEqual({ plan: 'pro', limits: PLAN_LIMITS.pro, overrides: [] });

    // Validation: duplicate keys, unknown keys, negative values.
    const duplicate = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({
        overrides: [
          { key: 'storageBytes', value: 1 },
          { key: 'storageBytes', value: 2 },
        ],
      });
    expect(duplicate.status).toBe(422);
    const badKey = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({ overrides: [{ key: 'nope', value: 1 }] });
    expect(badKey.status).toBe(422);
    const negative = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({ overrides: [{ key: 'storageBytes', value: -1 }] });
    expect(negative.status).toBe(422);

    const audit = await http()
      .get(`/api/v1/tenants/${tenantId}/audit-events`)
      .set(bearer(owner.accessToken));
    expect(audit.status).toBe(200);
    const actions = (audit.body as { action: string }[]).map((event) => event.action);
    expect(actions).toEqual([
      'tenant.quota_overrides_replaced',
      'tenant.quota_overrides_replaced',
      'tenant.quota_overrides_replaced',
      'tenant.plan_changed',
      'tenant.created',
    ]);
    expect(audit.body.find((event: { action: string }) => event.action === 'tenant.plan_changed')).toMatchObject({
      actorId: adminId,
      actorType: 'platform_admin',
      data: { from: 'free', to: 'pro' },
    });
  });

  it('enforces effective limits through EntitlementService.assertAllowed', async () => {
    const owner = await signIn('apple-sub-ent-quota');
    const tenantId = await createTenant(owner.accessToken, 'Danna Quota');

    await http()
      .put(`/api/v1/admin/tenants/${tenantId}/plan`)
      .set(bearer(adminToken))
      .send({ plan: 'pro' });
    await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({ overrides: [{ key: 'storageBytes', value: 1000 }] });

    const usage = await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer(owner.accessToken));
    const month = usage.body.ai.month as string;
    await setUsage(tenantId, 900, month, 5, 1);

    const refreshed = await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer(owner.accessToken));
    expect(refreshed.body.storage).toEqual({ usedBytes: 900, limitBytes: 1000 });
    expect(refreshed.body.ai).toMatchObject({ month, tokens: 5, calls: 1 });

    const entitlements = app.get(EntitlementService);
    // Storage: 900 used / 1000 limit.
    await expect(entitlements.assertAllowed(tenantId, { kind: 'storage', addBytes: 100 })).resolves.toBeUndefined();
    await quotaError(entitlements.assertAllowed(tenantId, { kind: 'storage', addBytes: 101 }), 'storage');
    await expect(entitlements.assertAllowed(tenantId, { kind: 'storage', addBytes: -500 })).resolves.toBeUndefined();

    // AI: 5 tokens of 2,000,000 and 1 call of 2,000 (pro defaults, no AI override).
    await expect(entitlements.assertAllowed(tenantId, { kind: 'aiTokens', tokens: 1_999_995 })).resolves.toBeUndefined();
    await quotaError(entitlements.assertAllowed(tenantId, { kind: 'aiTokens', tokens: 1_999_996 }), 'aiTokens');
    await expect(entitlements.assertAllowed(tenantId, { kind: 'aiCalls', calls: 1_999 })).resolves.toBeUndefined();
    await quotaError(entitlements.assertAllowed(tenantId, { kind: 'aiCalls', calls: 2_000 }), 'aiCalls');

    // Stores: override storesMax=9 on top of pro.
    await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({
        overrides: [
          { key: 'storageBytes', value: 1000 },
          { key: 'storesMax', value: 9 },
          { key: 'membersMax', value: 1 },
        ],
      });
    await expect(entitlements.assertAllowed(tenantId, { kind: 'stores', current: 8 })).resolves.toBeUndefined();
    await quotaError(entitlements.assertAllowed(tenantId, { kind: 'stores', current: 9 }), 'stores');
    // Members: the owner already occupies the single allowed seat.
    await quotaError(entitlements.assertAllowed(tenantId, { kind: 'members' }), 'members');

    // Override expiry: an expired override stops applying and falls back to the plan limit.
    const expired = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({
        overrides: [
          { key: 'storageBytes', value: 1000, expiresAt: new Date(Date.now() - 60_000).toISOString() },
        ],
      });
    expect(expired.status).toBe(200);
    expect(expired.body.overrides).toEqual([]);
    expect(expired.body.limits).toEqual(PLAN_LIMITS.pro);
    // storesMax/membersMax fall back to the pro defaults (5 / 30).
    await expect(entitlements.assertAllowed(tenantId, { kind: 'stores', current: 4 })).resolves.toBeUndefined();
    await quotaError(entitlements.assertAllowed(tenantId, { kind: 'stores', current: 5 }), 'stores');
    await expect(entitlements.assertAllowed(tenantId, { kind: 'members' })).resolves.toBeUndefined();
  });

  it('keeps existing data readable and deletable after a downgrade, and blocks new additions', async () => {
    const owner = await signIn('apple-sub-ent-downgrade');
    const tenantId = await createTenant(owner.accessToken, 'Danna Downgrade');

    await http()
      .put(`/api/v1/admin/tenants/${tenantId}/plan`)
      .set(bearer(adminToken))
      .send({ plan: 'pro' });
    const usage = await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer(owner.accessToken));
    const month = usage.body.ai.month as string;
    // Slightly above the free storage quota, well inside pro.
    const overFree = PLAN_LIMITS.free.storageBytes + 1;
    await setUsage(tenantId, overFree, month, 0, 0);

    // While on pro the data is inside the limit.
    const proUsage = await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer(owner.accessToken));
    expect(proUsage.body.storage).toEqual({ usedBytes: overFree, limitBytes: PLAN_LIMITS.pro.storageBytes });

    const downgraded = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/plan`)
      .set(bearer(adminToken))
      .send({ plan: 'free' });
    expect(downgraded.status).toBe(200);
    expect(downgraded.body.plan).toBe('free');

    // Data and counters are preserved; usage is over the new limit yet still readable.
    const freeUsage = await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer(owner.accessToken));
    expect(freeUsage.status).toBe(200);
    expect(freeUsage.body.plan).toBe('free');
    expect(freeUsage.body.storage).toEqual({ usedBytes: overFree, limitBytes: PLAN_LIMITS.free.storageBytes });

    const entitlements = app.get(EntitlementService);
    await quotaError(entitlements.assertAllowed(tenantId, { kind: 'storage', addBytes: 1 }), 'storage');
    // Deleting existing content still works, so the tenant can get back under the quota.
    await expect(entitlements.assertAllowed(tenantId, { kind: 'storage', addBytes: -1024 })).resolves.toBeUndefined();

    // Upgrading to max lifts the limit and removes the nullable caps (stores/members unlimited).
    await http()
      .put(`/api/v1/admin/tenants/${tenantId}/plan`)
      .set(bearer(adminToken))
      .send({ plan: 'max' });
    await expect(entitlements.assertAllowed(tenantId, { kind: 'storage', addBytes: 1 })).resolves.toBeUndefined();
    await expect(entitlements.assertAllowed(tenantId, { kind: 'stores', current: 500 })).resolves.toBeUndefined();
    await expect(entitlements.assertAllowed(tenantId, { kind: 'members', additional: 500 })).resolves.toBeUndefined();

    const audit = await http()
      .get(`/api/v1/tenants/${tenantId}/audit-events`)
      .set(bearer(owner.accessToken));
    expect(
      (audit.body as { action: string }[]).map((event) => event.action).slice(0, 3),
    ).toEqual(['tenant.plan_changed', 'tenant.plan_changed', 'tenant.plan_changed']);
  });
});