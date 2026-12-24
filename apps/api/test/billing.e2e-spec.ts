import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { BillingReconciliationService } from '../src/modules/billing/billing-reconciliation.service.js';
import {
  createAppleTestChain,
  makeNotificationJws,
  makeTransactionPayload,
  type AppleTestChain,
} from './helpers/apple-test-jws.js';

const TABLES = [
  'public.apple_subscription_notifications',
  'public.apple_subscriptions',
  'public.audit_events',
  'public.sample_items',
  'public.memberships',
  'public.user_identities',
  'public.users',
  'public.tenants',
  'public.platform_admins',
  'public.refresh_tokens',
];

const PRO_MONTHLY = 'cn.mypandora.danna.pro.monthly';
const PRO_YEARLY = 'cn.mypandora.danna.pro.yearly';
const MAX_YEARLY = 'cn.mypandora.danna.max.yearly';
const ADMIN_EMAIL = 'billing-admin@example.com';
const ADMIN_PASSWORD = 'correct horse battery';

interface SignedIn {
  userId: string;
  accessToken: string;
}

describe('Apple IAP billing and subscription lifecycle (e2e)', () => {
  let chain: AppleTestChain;
  let app: INestApplication;
  let pool: pg.Pool;
  let adminToken: string;
  let tokenService: TokenService;
  let clockOffset = 0;

  const nextSignedDate = () => Date.now() - 120_000 + (clockOffset += 1_000);
  const http = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  /** Direct user + token minting avoids SIWA's 10/min IP rate limit across many tenants. */
  const signIn = async (sub: string): Promise<SignedIn> => {
    const inserted = await pool.query('INSERT INTO users (display_name) VALUES ($1) RETURNING id', [sub]);
    const userId = inserted.rows[0].id as string;
    await pool.query(
      "INSERT INTO user_identities (user_id, provider, provider_subject, email) VALUES ($1, 'apple', $2, $3)",
      [userId, sub, `${sub}@example.com`],
    );
    const pair = await tokenService.issue(userId, { method: 'apple' });
    return { userId, accessToken: pair.accessToken };
  };

  const createTenant = async (token: string, name: string): Promise<string> => {
    const res = await http().post('/api/v1/tenants').set(bearer(token)).send({ name });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const sync = (token: string, tenantId: string, jws: string) =>
    http().post(`/api/v1/tenants/${tenantId}/billing/apple/sync`).set(bearer(token)).send({ receipt: jws });

  const restore = (token: string, tenantId: string, jws: string) =>
    http()
      .post(`/api/v1/tenants/${tenantId}/billing/apple/restore`)
      .set(bearer(token))
      .send({ receipt: jws });

  const notify = (jws: string) =>
    http().post('/api/v1/billing/apple/notifications').send({ signedPayload: jws });

  const view = async (token: string, tenantId: string) => {
    const res = await http().get(`/api/v1/tenants/${tenantId}/billing/subscription`).set(bearer(token));
    expect(res.status).toBe(200);
    return res.body as {
      subscription: { status: string; autoRenewStatus: boolean } | null;
      subscriptions: { status: string }[];
      plan: string;
      planSource: string;
    };
  };

  beforeAll(async () => {
    chain = createAppleTestChain();
    process.env.APPLE_ROOT_CA_PEM = chain.rootPem;
    delete process.env.APPLE_ENVIRONMENT;
    delete process.env.APPLE_ASC_ISSUER_ID;
    delete process.env.APPLE_ASC_KEY_ID;
    delete process.env.APPLE_ASC_PRIVATE_KEY;

    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    await migrate(drizzle(pool), { migrationsFolder: resolve(process.cwd(), 'drizzle') });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    tokenService = app.get(TokenService);
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
    await pool.query('INSERT INTO platform_admins (email, password_hash, display_name) VALUES ($1, $2, $3)', [
      ADMIN_EMAIL,
      await new PasswordHasher().hash(ADMIN_PASSWORD),
      'Billing Admin',
    ]);
    const res = await http()
      .post('/api/v1/admin/auth/sign-in')
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.status).toBe(200);
    adminToken = res.body.accessToken;
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    delete process.env.APPLE_ROOT_CA_PEM;
    chain?.cleanup();
  });

  it('guards endpoints by auth domain and owner role, and exposes product mappings', async () => {
    const owner = await signIn('iap-auth-owner');
    const tenantId = await createTenant(owner.accessToken, 'Billing Auth');
    const outsider = await signIn('iap-auth-outsider');
    const member = await signIn('iap-auth-member');
    await pool.query(
      "INSERT INTO memberships (tenant_id, user_id, role, status) VALUES ($1, $2, 'member', 'active')",
      [tenantId, member.userId],
    );

    expect((await http().get('/api/v1/billing/products')).status).toBe(401);
    const products = await http().get('/api/v1/billing/products').set(bearer(member.accessToken));
    expect(products.status).toBe(200);
    expect(products.body.products).toContainEqual({ productId: PRO_MONTHLY, plan: 'pro' });

    const jws = chain.signJws(makeTransactionPayload({ appAccountToken: tenantId }));
    expect((await sync(member.accessToken, tenantId, jws)).status).toBe(403);
    expect((await sync(outsider.accessToken, tenantId, jws)).status).toBe(404);
    expect((await http().post(`/api/v1/tenants/${tenantId}/billing/apple/sync`)).status).toBe(401);

    expect(
      (await http().get(`/api/v1/tenants/${tenantId}/billing/subscription`).set(bearer(member.accessToken)))
        .status,
    ).toBe(200);

    expect((await http().get(`/api/v1/admin/tenants/${tenantId}/subscription`)).status).toBe(401);
    expect(
      (await http().get(`/api/v1/admin/tenants/${tenantId}/subscription`).set(bearer(owner.accessToken)))
        .status,
    ).toBe(401);
    const adminView = await http()
      .get(`/api/v1/admin/tenants/${tenantId}/subscription`)
      .set(bearer(adminToken));
    expect(adminView.status).toBe(200);
    expect(adminView.body).toMatchObject({ plan: 'free', planSource: 'default' });
  });

  it('syncs a purchase by mapped plan, upgrades across tiers and downgrades to remaining active subscription', async () => {
    const owner = await signIn('iap-sync-owner');
    const tenantId = await createTenant(owner.accessToken, 'Sync Pro');

    const proJws = chain.signJws(
      makeTransactionPayload({
        originalTransactionId: 'orig-pro-1',
        productId: PRO_YEARLY,
        appAccountToken: tenantId,
        signedDate: nextSignedDate(),
      }),
    );
    const res = await sync(owner.accessToken, tenantId, proJws);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ plan: 'pro', planSource: 'apple_iap', updated: true });
    expect(res.body.subscription).toMatchObject({
      originalTransactionId: 'orig-pro-1',
      productId: PRO_YEARLY,
      plan: 'pro',
      status: 'active',
    });

    // Usage endpoint reflects pro limits immediately through EntitlementService.
    const usage = await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer(owner.accessToken));
    expect(usage.body.plan).toBe('pro');

    // Add a second concurrent max subscription: highest tier wins.
    const maxOrig = 'orig-max-1';
    const maxRes = await sync(
      owner.accessToken,
      tenantId,
      chain.signJws(
        makeTransactionPayload({
          originalTransactionId: maxOrig,
          productId: MAX_YEARLY,
          appAccountToken: tenantId,
          signedDate: nextSignedDate(),
        }),
      ),
    );
    expect(maxRes.body.plan).toBe('max');
    expect((await view(owner.accessToken, tenantId)).subscriptions).toHaveLength(2);

    // Max expires -> falls back to still-active pro subscription (not straight to free).
    const expireMax = await notify(
      makeNotificationJws(chain, {
        notificationType: 'EXPIRED',
        signedDate: nextSignedDate(),
        transactionPayload: makeTransactionPayload({
          originalTransactionId: maxOrig,
          productId: MAX_YEARLY,
          appAccountToken: tenantId,
          expiresInMs: -60_000,
        }),
      }),
    );
    expect(expireMax.status).toBe(200);
    const afterMaxExpiry = await view(owner.accessToken, tenantId);
    expect(afterMaxExpiry.plan).toBe('pro');
    expect(afterMaxExpiry.planSource).toBe('apple_iap');
  });

  it('rejects invalid JWS, unmapped products and mismatched appAccountToken with 422 codes', async () => {
    const owner = await signIn('iap-invalid-owner');
    const tenantId = await createTenant(owner.accessToken, 'Invalid Receipts');

    const unmapped = await sync(
      owner.accessToken,
      tenantId,
      chain.signJws(makeTransactionPayload({ productId: 'cn.mypandora.danna.unknown.sku' })),
    );
    expect(unmapped.status).toBe(422);
    expect(unmapped.body.code).toBe('APPLE_PRODUCT_UNMAPPED');

    const mismatchToken = await sync(
      owner.accessToken,
      tenantId,
      chain.signJws(makeTransactionPayload({ appAccountToken: randomUUID() })),
    );
    expect(mismatchToken.status).toBe(422);
    expect(mismatchToken.body.code).toBe('APPLE_APP_ACCOUNT_TOKEN_MISMATCH');

    const valid = chain.signJws(makeTransactionPayload());
    const [h, , s] = valid.split('.');
    const tampered = `${h}.${Buffer.from(JSON.stringify(makeTransactionPayload({ productId: PRO_MONTHLY }))).toString('base64url')}.${s}`;
    const bad = await sync(owner.accessToken, tenantId, tampered);
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('APPLE_RECEIPT_INVALID');

    // Bad UUID token (signed, so passes JWS, fails payload validation).
    const badUuid = await sync(
      owner.accessToken,
      tenantId,
      chain.signJws(makeTransactionPayload({ appAccountToken: 'not-uuid' })),
    );
    expect(badUuid.status).toBe(422);

    // Tenant untouched by all failures.
    expect(await view(owner.accessToken, tenantId)).toMatchObject({ plan: 'free', planSource: 'default' });
  });

  it('prevents cross-tenant theft of an active chain and allows claiming an expired chain', async () => {
    const ownerA = await signIn('iap-xtenant-a');
    const ownerB = await signIn('iap-xtenant-b');
    const tenantA = await createTenant(ownerA.accessToken, 'Tenant A');
    const tenantB = await createTenant(ownerB.accessToken, 'Tenant B');
    const orig = 'orig-shared-1';

    const buyRes = await sync(
      ownerA.accessToken,
      tenantA,
      chain.signJws(makeTransactionPayload({ originalTransactionId: orig, signedDate: nextSignedDate() })),
    );
    expect(buyRes.status).toBe(200);

    // Even without appAccountToken, tenant B cannot bind a chain actively bound to tenant A.
    const stealActive = await sync(
      ownerB.accessToken,
      tenantB,
      chain.signJws(
        makeTransactionPayload({
          originalTransactionId: orig,
          appAccountToken: null,
          signedDate: nextSignedDate(),
        }),
      ),
    );
    expect(stealActive.status).toBe(409);
    expect(stealActive.body.code).toBe('APPLE_SUBSCRIPTION_BOUND_TO_OTHER_TENANT');

    // Expire the chain on A via notification, then B can claim the expired chain.
    const expiredNote = await notify(
      makeNotificationJws(chain, {
        notificationType: 'EXPIRED',
        signedDate: nextSignedDate(),
        transactionPayload: makeTransactionPayload({
          originalTransactionId: orig,
          expiresInMs: -60_000,
          appAccountToken: null,
        }),
      }),
    );
    expect(expiredNote.status).toBe(200);
    expect((await view(ownerA.accessToken, tenantA)).plan).toBe('free');

    const claimExpired = await sync(
      ownerB.accessToken,
      tenantB,
      chain.signJws(
        makeTransactionPayload({
          originalTransactionId: orig,
          appAccountToken: tenantB,
          expiresInMs: -60_000,
          signedDate: nextSignedDate(),
        }),
      ),
    );
    expect(claimExpired.status).toBe(200);
    expect(claimExpired.body.subscription.tenantId).toBe(tenantB);
    expect((await view(ownerA.accessToken, tenantA)).subscriptions).toHaveLength(0);
    expect((await view(ownerB.accessToken, tenantB)).subscriptions).toHaveLength(1);
  });

  it('deduplicates notificationUUID, ignores stale out-of-order events and handles TEST notifications', async () => {
    const owner = await signIn('iap-notify-owner');
    const tenantId = await createTenant(owner.accessToken, 'Notify Lifecycle');
    const orig = 'orig-notify-1';
    const signedDate1 = nextSignedDate();
    await sync(
      owner.accessToken,
      tenantId,
      chain.signJws(
        makeTransactionPayload({
          originalTransactionId: orig,
          productId: PRO_MONTHLY,
          appAccountToken: tenantId,
          signedDate: signedDate1,
          expiresInMs: 20 * 24 * 60 * 60 * 1000,
        }),
      ),
    );

    // Create business data to verify downgrade never deletes tenant data.
    const createdItem = await http()
      .post(`/api/v1/tenants/${tenantId}/sample-items`)
      .set(bearer(owner.accessToken))
      .send({ title: 'Keep me across downgrades', content: 'important' });
    expect(createdItem.status).toBe(201);

    // TEST notification has no transaction payload and is ACKed once.
    const testUuid = randomUUID();
    const testRes = await notify(
      makeNotificationJws(chain, {
        notificationType: 'TEST',
        omitTransaction: true,
        notificationUuid: testUuid,
      }),
    );
    expect(testRes.status).toBe(200);
    expect(testRes.body).toEqual({ handled: true });
    const testDup = await notify(
      makeNotificationJws(chain, {
        notificationType: 'TEST',
        omitTransaction: true,
        notificationUuid: testUuid,
      }),
    );
    expect(testDup.body).toEqual({ handled: true, duplicate: true });

    // Renewal notification at T+10s pushes expiry further and sets signedDate forward.
    const renewDate = nextSignedDate() + 10_000;
    const newExpiry = Date.now() + 40 * 24 * 60 * 60 * 1000;
    const renewUuid = randomUUID();
    const renewRes = await notify(
      makeNotificationJws(chain, {
        notificationType: 'DID_RENEW',
        notificationUuid: renewUuid,
        signedDate: renewDate,
        transactionPayload: makeTransactionPayload({
          originalTransactionId: orig,
          productId: PRO_MONTHLY,
          transactionId: 'tx-renew-2',
          expiresInMs: 40 * 24 * 60 * 60 * 1000,
          signedDate: renewDate - 2_000,
        }),
        renewalPayload: { autoRenewStatus: 1 },
      }),
    );
    expect(renewRes.status).toBe(200);
    const renewedView = await view(owner.accessToken, tenantId);
    expect(renewedView.plan).toBe('pro');
    expect(renewedView.subscription?.autoRenewStatus).toBe(true);

    // Duplicate delivery of exact same notificationUUID is a no-op.
    const dupRenew = await notify(
      makeNotificationJws(chain, {
        notificationType: 'DID_RENEW',
        notificationUuid: renewUuid,
        signedDate: renewDate,
        transactionPayload: makeTransactionPayload({
          originalTransactionId: orig,
          transactionId: 'tx-renew-2',
          expiresInMs: 40 * 24 * 60 * 60 * 1000,
          signedDate: renewDate - 2_000,
        }),
      }),
    );
    expect(dupRenew.body).toEqual({ handled: true, duplicate: true });

    // Out-of-order EXPIRED notification stamped BEFORE renewDate must not roll back active state.
    const staleUuid = randomUUID();
    const staleRes = await notify(
      makeNotificationJws(chain, {
        notificationType: 'EXPIRED',
        notificationUuid: staleUuid,
        signedDate: signedDate1 + 1_000,
        transactionPayload: makeTransactionPayload({
          originalTransactionId: orig,
          expiresInMs: -60_000,
        }),
      }),
    );
    expect(staleRes.status).toBe(200);
    expect((await view(owner.accessToken, tenantId)).plan).toBe('pro');
    expect(newExpiry).toBeGreaterThan(Date.now());

    const staleRow = await pool.query(
      'SELECT result FROM apple_subscription_notifications WHERE notification_uuid = $1',
      [staleUuid],
    );
    expect(staleRow.rows[0].result).toBe('ignored_stale');
    const totalNotes = await pool.query('SELECT count(*)::int AS c FROM apple_subscription_notifications');
    expect(totalNotes.rows[0].c).toBe(3);

    // REFUND downgrades to free and preserves business data.
    const refundRes = await notify(
      makeNotificationJws(chain, {
        notificationType: 'REFUND',
        signedDate: nextSignedDate() + 50_000,
        transactionPayload: makeTransactionPayload({
          originalTransactionId: orig,
          revocationDate: Date.now(),
          expiresInMs: -60_000,
        }),
      }),
    );
    expect(refundRes.status).toBe(200);
    const afterRefund = await view(owner.accessToken, tenantId);
    expect(afterRefund).toMatchObject({ plan: 'free', planSource: 'default' });
    expect(afterRefund.subscription?.status).toBe('revoked');

    const items = await http().get(`/api/v1/tenants/${tenantId}/sample-items`).set(bearer(owner.accessToken));
    expect(items.status).toBe(200);
    expect(items.body.data).toHaveLength(1);
  });

  it('handles grace period and billing_retry transitions correctly', async () => {
    const owner = await signIn('iap-grace-owner');
    const tenantId = await createTenant(owner.accessToken, 'Grace Period');
    const orig = 'orig-grace-1';
    await sync(
      owner.accessToken,
      tenantId,
      chain.signJws(
        makeTransactionPayload({
          originalTransactionId: orig,
          productId: PRO_MONTHLY,
          appAccountToken: tenantId,
          signedDate: nextSignedDate(),
        }),
      ),
    );

    const graceUntil = Date.now() + 5 * 24 * 60 * 60 * 1000;
    await notify(
      makeNotificationJws(chain, {
        notificationType: 'DID_FAIL_TO_RENEW',
        subtype: 'GRACE_PERIOD',
        signedDate: nextSignedDate(),
        transactionPayload: makeTransactionPayload({ originalTransactionId: orig, expiresInMs: -60_000 }),
        renewalPayload: { autoRenewStatus: 1, gracePeriodExpiresDate: graceUntil },
      }),
    );
    expect((await view(owner.accessToken, tenantId)).subscription?.status).toBe('grace_period');
    expect((await view(owner.accessToken, tenantId)).plan).toBe('pro');

    // Grace period ended and still failing: moves to billing_retry, which does NOT grant paid plan.
    await notify(
      makeNotificationJws(chain, {
        notificationType: 'DID_FAIL_TO_RENEW',
        subtype: null,
        signedDate: nextSignedDate(),
        transactionPayload: makeTransactionPayload({ originalTransactionId: orig, expiresInMs: -60_000 }),
        renewalPayload: { autoRenewStatus: 1 },
      }),
    );
    const retryView = await view(owner.accessToken, tenantId);
    expect(retryView.subscription?.status).toBe('billing_retry');
    expect(retryView.plan).toBe('free');
    expect(retryView.planSource).toBe('default');
  });

  it('returns 503 for fresh unknown first-purchase notifications (no dedupe row) and ACKs unknown older than 24h', async () => {
    const unknownTxId = 'orig-unknown-first';
    const uuid1 = randomUUID();
    const freshJws = makeNotificationJws(chain, {
      notificationType: 'SUBSCRIBED',
      notificationUuid: uuid1,
      signedDate: Date.now(),
      transactionPayload: makeTransactionPayload({ originalTransactionId: unknownTxId }),
    });
    const first = await notify(freshJws);
    expect(first.status).toBe(503);
    expect(first.body.code).toBe('APPLE_UNKNOWN_SUBSCRIPTION_RETRY');
    const dedupeCount = await pool.query(
      'SELECT count(*)::int AS c FROM apple_subscription_notifications WHERE notification_uuid = $1',
      [uuid1],
    );
    expect(dedupeCount.rows[0].c).toBe(0);

    // After client sync creates the chain, Apple's retry of the same notificationUUID succeeds.
    const owner = await signIn('iap-unknown-owner');
    const tenantId = await createTenant(owner.accessToken, 'Unknown First');
    await sync(
      owner.accessToken,
      tenantId,
      chain.signJws(
        makeTransactionPayload({
          originalTransactionId: unknownTxId,
          appAccountToken: tenantId,
          signedDate: Date.now() - 30_000,
        }),
      ),
    );
    const retry = await notify(freshJws);
    expect(retry.status).toBe(200);
    expect(retry.body.handled).toBe(true);

    // Old unknown notification (>24h) is ACKed and recorded as unknown_acked.
    const uuidOld = randomUUID();
    const oldRes = await notify(
      makeNotificationJws(chain, {
        notificationType: 'DID_RENEW',
        notificationUuid: uuidOld,
        signedDate: Date.now() - 25 * 60 * 60 * 1000,
        transactionPayload: makeTransactionPayload({ originalTransactionId: 'orig-never-existed' }),
      }),
    );
    expect(oldRes.status).toBe(200);
    const oldRow = await pool.query(
      'SELECT result FROM apple_subscription_notifications WHERE notification_uuid = $1',
      [uuidOld],
    );
    expect(oldRow.rows[0].result).toBe('unknown_acked');
  });

  it('does not let Apple expiry/refund overwrite an admin manual plan (planSource = manual)', async () => {
    const owner = await signIn('iap-manual-owner');
    const tenantId = await createTenant(owner.accessToken, 'Manual Override');
    const orig = 'orig-manual-1';
    await sync(
      owner.accessToken,
      tenantId,
      chain.signJws(
        makeTransactionPayload({
          originalTransactionId: orig,
          productId: PRO_MONTHLY,
          appAccountToken: tenantId,
          signedDate: nextSignedDate(),
        }),
      ),
    );
    expect(await view(owner.accessToken, tenantId)).toMatchObject({ plan: 'pro', planSource: 'apple_iap' });

    const manual = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/plan`)
      .set(bearer(adminToken))
      .send({ plan: 'max' });
    expect(manual.status).toBe(200);
    expect(manual.body).toMatchObject({ plan: 'max', planSource: 'manual' });

    await notify(
      makeNotificationJws(chain, {
        notificationType: 'EXPIRED',
        signedDate: nextSignedDate(),
        transactionPayload: makeTransactionPayload({ originalTransactionId: orig, expiresInMs: -60_000 }),
      }),
    );
    const after = await view(owner.accessToken, tenantId);
    expect(after.subscription?.status).toBe('expired');
    expect(after).toMatchObject({ plan: 'max', planSource: 'manual' });
  });

  it('restore returns active entitlement for valid current receipt and restored=false for expired ones', async () => {
    const owner = await signIn('iap-restore-owner');
    const tenantId = await createTenant(owner.accessToken, 'Restore Tenant');

    const active = await restore(
      owner.accessToken,
      tenantId,
      chain.signJws(
        makeTransactionPayload({ originalTransactionId: 'orig-restore-1', appAccountToken: tenantId }),
      ),
    );
    expect(active.status).toBe(200);
    expect(active.body).toMatchObject({ restored: true, plan: 'pro', planSource: 'apple_iap' });

    // Local reconciliation sweep downgrades tenants whose apple_iap subscriptions all expired.
    await pool.query(
      "UPDATE apple_subscriptions SET status = 'expired', expires_at = NOW() - interval '1 hour' WHERE original_transaction_id = 'orig-restore-1'",
    );
    const summary = await app.get(BillingReconciliationService).reconcileNow();
    expect(summary.expiredLocallyAdjusted).toBeGreaterThanOrEqual(1);
    expect(await view(owner.accessToken, tenantId)).toMatchObject({ plan: 'free', planSource: 'default' });

    const expiredRestore = await restore(
      owner.accessToken,
      tenantId,
      chain.signJws(
        makeTransactionPayload({ originalTransactionId: 'orig-restore-expired', expiresInMs: -10_000 }),
      ),
    );
    expect(expiredRestore.status).toBe(200);
    expect(expiredRestore.body).toMatchObject({ restored: false, plan: 'free' });
  });
});
