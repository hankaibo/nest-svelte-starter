import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { AppleIdTokenVerifier } from '../src/modules/tenant-auth/apple-id-token.verifier.js';
import { SyncRegistry } from '../src/modules/sync/sync.registry.js';

const TABLES = [
  'public.audit_events',
  'public.sync_changes',
  'public.sync_mutations',
  'public.sync_records',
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

interface SignedIn {
  userId: string;
  accessToken: string;
}

describe('personal tenant and generic sync (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;

  const http = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  const signIn = async (sub: string): Promise<SignedIn> => {
    const res = await http().post('/api/v1/tenant/auth/apple').send({ identityToken: sub });
    expect(res.status).toBe(200);
    return { userId: res.body.user.id as string, accessToken: res.body.accessToken as string };
  };

  const ensurePersonal = async (accessToken: string) => {
    const res = await http().post('/api/v1/tenants/personal').set(bearer(accessToken));
    expect(res.status).toBe(201);
    return res.body as { id: string; name: string; slug: string; kind: string; role: string };
  };

  const createTenant = async (accessToken: string, name: string): Promise<string> => {
    const res = await http().post('/api/v1/tenants').set(bearer(accessToken)).send({ name });
    expect(res.status).toBe(201);
    expect(res.body.kind).toBe('team');
    return res.body.id as string;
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
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('provisions one personal tenant per user idempotently, even under concurrent calls', async () => {
    const user = await signIn('apple-personal');
    const [first, second] = await Promise.all([
      http().post('/api/v1/tenants/personal').set(bearer(user.accessToken)),
      http().post('/api/v1/tenants/personal').set(bearer(user.accessToken)),
    ]);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.id).toBe(second.body.id);
    expect(first.body).toMatchObject({ kind: 'personal', role: 'owner' });

    const personal = await ensurePersonal(user.accessToken);
    expect(personal.id).toBe(first.body.id);
    const teamId = await createTenant(user.accessToken, 'Danna Flagship');

    const listed = await http().get('/api/v1/tenants').set(bearer(user.accessToken));
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: personal.id, kind: 'personal', role: 'owner' }),
        expect.objectContaining({ id: teamId, kind: 'team', role: 'owner' }),
      ]),
    );

    const count = await pool.query(
      "SELECT count(*)::int AS count FROM tenants WHERE kind = 'personal' AND id = $1",
      [personal.id],
    );
    expect(count.rows[0].count).toBe(1);
    const personalTotal = await pool.query(
      "SELECT count(*)::int AS count FROM tenants WHERE kind = 'personal'",
    );
    expect(personalTotal.rows[0].count).toBe(1);

    // A second user gets an independent personal tenant; no token means 401.
    const other = await signIn('apple-personal-other');
    const otherPersonal = await ensurePersonal(other.accessToken);
    expect(otherPersonal.id).not.toBe(personal.id);
    expect((await http().post('/api/v1/tenants/personal')).status).toBe(401);
  });

  it('pulls REST writes, pushes idempotently, detects version conflicts and returns delete tombstones', async () => {
    const owner = await signIn('apple-sync-owner');
    const tenantId = await createTenant(owner.accessToken, 'Angel Schedule');
    const base = `/api/v1/tenants/${tenantId}`;
    const syncUrl = `${base}/sync`;
    const auth = bearer(owner.accessToken);

    const empty = await http().get(`${syncUrl}/changes`).set(auth);
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ cursor: '0', hasMore: false, changes: [] });

    // Normal REST write is recorded in the same transaction as the business row.
    const created = await http()
      .post(`${base}/sample-items`)
      .set(auth)
      .send({ title: 'REST item', content: 'created online' });
    expect(created.status).toBe(201);
    const restId = created.body.id as string;

    const afterCreate = await http().get(`${syncUrl}/changes`).set(auth);
    expect(afterCreate.status).toBe(200);
    expect(afterCreate.body.changes).toHaveLength(1);
    expect(afterCreate.body.changes[0]).toMatchObject({
      resource: 'sample_item',
      recordId: restId,
      operation: 'upsert',
      version: 1,
      payload: { id: restId, title: 'REST item', content: 'created online' },
    });
    let cursor = afterCreate.body.cursor as string;

    const patched = await http()
      .patch(`${base}/sample-items/${restId}`)
      .set(auth)
      .send({ title: 'REST item renamed' });
    expect(patched.status).toBe(200);

    const afterPatch = await http().get(`${syncUrl}/changes`).set(auth).query({ since: cursor });
    expect(afterPatch.body.changes).toHaveLength(1);
    expect(afterPatch.body.changes[0]).toMatchObject({
      recordId: restId,
      operation: 'upsert',
      version: 2,
      payload: { title: 'REST item renamed' },
    });
    cursor = afterPatch.body.cursor as string;

    // Offline create with a client-generated id and capture timestamp.
    const offlineId = randomUUID();
    const createChange = {
      idempotencyKey: 'create-offline-1',
      resource: 'sample_item',
      recordId: offlineId,
      operation: 'upsert',
      payload: { title: 'Offline item', content: 'from phone', createdAt: '2026-12-24T08:00:00.000Z' },
    };
    const pushed = await http().post(`${syncUrl}/push`).set(auth).send({ changes: [createChange] });
    expect(pushed.status).toBe(200);
    expect(pushed.body.results).toHaveLength(1);
    expect(pushed.body.results[0]).toMatchObject({
      idempotencyKey: 'create-offline-1',
      status: 'applied',
      version: 1,
      seq: expect.any(String),
      payload: {
        id: offlineId,
        title: 'Offline item',
        content: 'from phone',
        createdAt: '2026-12-24T08:00:00.000Z',
      },
    });

    const afterPush = await http().get(`${syncUrl}/changes`).set(auth).query({ since: cursor });
    expect(afterPush.body.changes).toHaveLength(1);
    expect(afterPush.body.changes[0]).toMatchObject({
      recordId: offlineId,
      operation: 'upsert',
      version: 1,
      seq: pushed.body.results[0].seq,
    });
    const beforeRetryCursor = afterPush.body.cursor as string;

    // Retrying the same idempotency key returns the stored result and appends no change.
    const retried = await http().post(`${syncUrl}/push`).set(auth).send({ changes: [createChange] });
    expect(retried.status).toBe(200);
    expect(retried.body).toEqual(pushed.body);
    const afterRetry = await http()
      .get(`${syncUrl}/changes`)
      .set(auth)
      .query({ since: beforeRetryCursor });
    expect(afterRetry.body.changes).toEqual([]);
    cursor = beforeRetryCursor;

    // Update with the expected baseVersion succeeds and increments the version.
    const updated = await http()
      .post(`${syncUrl}/push`)
      .set(auth)
      .send({
        changes: [
          {
            idempotencyKey: 'update-offline-2',
            resource: 'sample_item',
            recordId: offlineId,
            operation: 'upsert',
            baseVersion: 1,
            payload: { title: 'Offline item v2', content: null },
          },
        ],
      });
    expect(updated.status).toBe(200);
    expect(updated.body.results[0]).toMatchObject({ status: 'applied', version: 2 });
    cursor = (
      await http().get(`${syncUrl}/changes`).set(auth).query({ since: cursor })
    ).body.cursor as string;

    // Stale baseVersion returns the current server snapshot and does not write.
    const staleChange = {
      idempotencyKey: 'stale-update-3',
      resource: 'sample_item',
      recordId: offlineId,
      operation: 'upsert',
      baseVersion: 1,
      payload: { title: 'Stale client title', content: 'stale' },
    };
    const conflict = await http().post(`${syncUrl}/push`).set(auth).send({ changes: [staleChange] });
    expect(conflict.status).toBe(200);
    expect(conflict.body.results[0]).toMatchObject({
      status: 'conflict',
      version: 2,
      seq: null,
      payload: { id: offlineId, title: 'Offline item v2', content: null },
    });
    expect(
      (await http().get(`${base}/sample-items/${offlineId}`).set(auth)).body.title,
    ).toBe('Offline item v2');
    expect(
      await http().get(`${syncUrl}/changes`).set(auth).query({ since: cursor }),
    ).toMatchObject({ status: 200, body: { changes: [] } });
    const conflictRetry = await http().post(`${syncUrl}/push`).set(auth).send({ changes: [staleChange] });
    expect(conflictRetry.body).toEqual(conflict.body);

    // Reusing an idempotency key with a different payload is rejected per item instead of
    // replaying stale data or failing the whole batch.
    const mismatchedPayload = await http()
      .post(`${syncUrl}/push`)
      .set(auth)
      .send({
        changes: [
          {
            idempotencyKey: 'update-offline-2',
            resource: 'sample_item',
            recordId: offlineId,
            operation: 'upsert',
            baseVersion: 1,
            payload: { title: 'Different payload', content: 'different' },
          },
        ],
      });
    expect(mismatchedPayload.status).toBe(200);
    expect(mismatchedPayload.body.results[0]).toMatchObject({
      idempotencyKey: 'update-offline-2',
      status: 'failed',
      errorCode: 'SYNC_IDEMPOTENCY_CONFLICT',
      seq: null,
    });

    // Omitting baseVersion on an existing record is treated as a conflict, never an overwrite.
    const missingBaseVersion = await http()
      .post(`${syncUrl}/push`)
      .set(auth)
      .send({
        changes: [
          {
            idempotencyKey: 'missing-base-version',
            resource: 'sample_item',
            recordId: offlineId,
            operation: 'upsert',
            payload: { title: 'Blind overwrite', content: 'nope' },
          },
        ],
      });
    expect(missingBaseVersion.status).toBe(200);
    expect(missingBaseVersion.body.results[0]).toMatchObject({
      status: 'conflict',
      version: 2,
      payload: { id: offlineId, title: 'Offline item v2', content: null },
    });
    expect((await http().get(`${base}/sample-items/${offlineId}`).set(auth)).body.title).toBe(
      'Offline item v2',
    );

    // Delete with matching baseVersion creates a tombstone and removes the business row.
    const deleted = await http()
      .post(`${syncUrl}/push`)
      .set(auth)
      .send({
        changes: [
          {
            idempotencyKey: 'delete-offline-4',
            resource: 'sample_item',
            recordId: offlineId,
            operation: 'delete',
            baseVersion: 2,
          },
        ],
      });
    expect(deleted.status).toBe(200);
    expect(deleted.body.results[0]).toMatchObject({
      status: 'applied',
      version: 3,
      payload: null,
      seq: expect.any(String),
    });
    expect((await http().get(`${base}/sample-items/${offlineId}`).set(auth)).status).toBe(404);
    const tombstones = await http().get(`${syncUrl}/changes`).set(auth).query({ since: cursor });
    expect(tombstones.body.changes).toHaveLength(1);
    expect(tombstones.body.changes[0]).toMatchObject({
      recordId: offlineId,
      operation: 'delete',
      version: 3,
      payload: null,
    });
  });

  it('serializes concurrent pushes on the same record so only one wins a baseVersion', async () => {
    const owner = await signIn('apple-sync-concurrent');
    const tenantId = await createTenant(owner.accessToken, 'Concurrent Sync');
    const base = `/api/v1/tenants/${tenantId}`;
    const syncUrl = `${base}/sync`;
    const auth = bearer(owner.accessToken);
    const recordId = randomUUID();

    const created = await http()
      .post(`${syncUrl}/push`)
      .set(auth)
      .send({
        changes: [
          {
            idempotencyKey: 'concurrent-create',
            resource: 'sample_item',
            recordId,
            operation: 'upsert',
            payload: { title: 'Initial', content: 'v1' },
          },
        ],
      });
    expect(created.status).toBe(200);
    expect(created.body.results[0]).toMatchObject({ status: 'applied', version: 1 });

    const [first, second] = await Promise.all([
      http()
        .post(`${syncUrl}/push`)
        .set(auth)
        .send({
          changes: [
            {
              idempotencyKey: 'concurrent-a',
              resource: 'sample_item',
              recordId,
              operation: 'upsert',
              baseVersion: 1,
              payload: { title: 'Writer A', content: 'a' },
            },
          ],
        }),
      http()
        .post(`${syncUrl}/push`)
        .set(auth)
        .send({
          changes: [
            {
              idempotencyKey: 'concurrent-b',
              resource: 'sample_item',
              recordId,
              operation: 'upsert',
              baseVersion: 1,
              payload: { title: 'Writer B', content: 'b' },
            },
          ],
        }),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const outcomes = [first.body.results[0], second.body.results[0]].sort((a, b) =>
      String(a.status).localeCompare(String(b.status)),
    );
    expect(outcomes.map((r) => r.status)).toEqual(['applied', 'conflict']);
    expect(outcomes[0].version).toBe(2);
    expect(outcomes[1].version).toBe(2);
    const winnerTitle = outcomes[0].payload.title as string;
    expect((await http().get(`${base}/sample-items/${recordId}`).set(auth)).body.title).toBe(winnerTitle);
  });

  it('filters resources, paginates with a cursor, isolates failed changes and isolates tenants', async () => {
    const owner = await signIn('apple-sync-batch');
    const tenantId = await createTenant(owner.accessToken, 'MyHospital');
    const base = `/api/v1/tenants/${tenantId}`;
    const syncUrl = `${base}/sync`;
    const auth = bearer(owner.accessToken);

    for (const title of ['One', 'Two', 'Three']) {
      const res = await http().post(`${base}/sample-items`).set(auth).send({ title });
      expect(res.status).toBe(201);
    }

    const firstPage = await http()
      .get(`${syncUrl}/changes`)
      .set(auth)
      .query({ limit: 1, resources: 'sample_item' });
    expect(firstPage.status).toBe(200);
    expect(firstPage.body).toMatchObject({ hasMore: true });
    expect(firstPage.body.changes).toHaveLength(1);
    expect(firstPage.body.changes[0].payload.title).toBe('One');

    const secondPage = await http()
      .get(`${syncUrl}/changes`)
      .set(auth)
      .query({ limit: 1, since: firstPage.body.cursor });
    expect(secondPage.body).toMatchObject({ hasMore: true });
    expect(secondPage.body.changes[0].payload.title).toBe('Two');

    const otherResource = await http()
      .get(`${syncUrl}/changes`)
      .set(auth)
      .query({ resources: 'other_resource' });
    expect(otherResource.status).toBe(200);
    expect(otherResource.body.changes).toEqual([]);

    // An unknown resource is isolated to its own failed result; healthy siblings still apply.
    const mixedBatch = await http()
      .post(`${syncUrl}/push`)
      .set(auth)
      .send({
        changes: [
          {
            idempotencyKey: 'batch-valid-1',
            resource: 'sample_item',
            recordId: randomUUID(),
            operation: 'upsert',
            payload: { title: 'Healthy sibling' },
          },
          {
            idempotencyKey: 'batch-unknown-2',
            resource: 'unknown_resource',
            recordId: randomUUID(),
            operation: 'upsert',
            payload: {},
          },
          {
            idempotencyKey: 'batch-invalid-3',
            resource: 'sample_item',
            recordId: randomUUID(),
            operation: 'upsert',
            payload: { title: '' },
          },
          {
            idempotencyKey: 'batch-valid-4',
            resource: 'sample_item',
            recordId: randomUUID(),
            operation: 'upsert',
            payload: { title: 'Healthy after bad items' },
          },
        ],
      });
    expect(mixedBatch.status).toBe(200);
    expect(mixedBatch.body.results.map((result: { status: string }) => result.status)).toEqual([
      'applied',
      'failed',
      'failed',
      'applied',
    ]);
    expect(mixedBatch.body.results[1]).toMatchObject({
      idempotencyKey: 'batch-unknown-2',
      status: 'failed',
      errorCode: 'validation_failed',
    });
    expect(mixedBatch.body.results[2]).toMatchObject({
      idempotencyKey: 'batch-invalid-3',
      status: 'failed',
      errorCode: 'validation_failed',
      seq: null,
    });
    const healthyCount = await pool.query(
      "SELECT count(*)::int AS count FROM sample_items WHERE title IN ('Healthy sibling', 'Healthy after bad items')",
    );
    expect(healthyCount.rows[0].count).toBe(2);

    // Reusing an idempotency key with a different payload is a failed item, not a poisoned batch.
    const poisonBatch = await http()
      .post(`${syncUrl}/push`)
      .set(auth)
      .send({
        changes: [
          {
            idempotencyKey: 'batch-valid-1',
            resource: 'sample_item',
            recordId: randomUUID(),
            operation: 'upsert',
            payload: { title: 'Reused key, different payload' },
          },
          {
            idempotencyKey: 'batch-after-poison',
            resource: 'sample_item',
            recordId: randomUUID(),
            operation: 'upsert',
            payload: { title: 'Applied after idempotency conflict' },
          },
        ],
      });
    expect(poisonBatch.status).toBe(200);
    expect(poisonBatch.body.results[0]).toMatchObject({
      idempotencyKey: 'batch-valid-1',
      status: 'failed',
      errorCode: 'SYNC_IDEMPOTENCY_CONFLICT',
    });
    expect(poisonBatch.body.results[1]).toMatchObject({ status: 'applied' });
    const afterPoison = await pool.query(
      "SELECT count(*)::int AS count FROM sample_items WHERE title = 'Applied after idempotency conflict'",
    );
    expect(afterPoison.rows[0].count).toBe(1);

    // Another tenant cannot read or write this tenant's sync stream or records.
    const stranger = await signIn('apple-sync-stranger');
    const strangerTenantId = await createTenant(stranger.accessToken, 'Stranger');
    expect(
      (await http().get(`${syncUrl}/changes`).set(bearer(stranger.accessToken))).status,
    ).toBe(404);
    const strangerFeed = await http()
      .get(`/api/v1/tenants/${strangerTenantId}/sync/changes`)
      .set(bearer(stranger.accessToken));
    expect(strangerFeed.body.changes).toEqual([]);

    const existing = await pool.query('SELECT id FROM sample_items WHERE tenant_id = $1 LIMIT 1', [tenantId]);
    const foreignDelete = await http()
      .post(`/api/v1/tenants/${strangerTenantId}/sync/push`)
      .set(bearer(stranger.accessToken))
      .send({
        changes: [
          {
            idempotencyKey: 'cross-tenant-delete',
            resource: 'sample_item',
            recordId: existing.rows[0].id,
            operation: 'delete',
          },
        ],
      });
    expect(foreignDelete.status).toBe(200);
    expect(foreignDelete.body.results[0]).toMatchObject({
      idempotencyKey: 'cross-tenant-delete',
      status: 'failed',
      errorCode: 'conflict',
    });
    expect(
      (await pool.query('SELECT count(*)::int AS count FROM sample_items WHERE id = $1', [existing.rows[0].id]))
        .rows[0].count,
    ).toBe(1);
  });

  it('isolates deterministic database constraint errors while propagating transient database errors', async () => {
    const owner = await signIn('apple-sync-db-errors');
    const tenantId = await createTenant(owner.accessToken, 'Constraint Test');
    const base = `/api/v1/tenants/${tenantId}`;
    const auth = bearer(owner.accessToken);
    const duplicateRecordId = randomUUID();
    const transientRecordId = randomUUID();

    app.get(SyncRegistry).register({
      resource: 'test_constraint_item',
      apply: (_conn, context) => {
        if (context.recordId === duplicateRecordId) {
          if (context.operation === 'delete') return Promise.resolve({ payload: null });
          const cause = Object.assign(new Error('duplicate key value violates unique constraint'), {
            code: '23505',
            constraint: 'sample_items_pkey',
            table: 'sample_items',
          });
          throw new Error('Failed query', { cause });
        }
        if (context.recordId === transientRecordId) {
          const cause = Object.assign(new Error('could not serialize access'), { code: '40001' });
          throw new Error('Failed query', { cause });
        }
        return Promise.resolve({ payload: context.payload ?? null });
      },
    });

    const mixed = await http()
      .post(`${base}/sync/push`)
      .set(auth)
      .send({
        changes: [
          {
            idempotencyKey: 'db-constraint-1',
            resource: 'test_constraint_item',
            recordId: duplicateRecordId,
            operation: 'upsert',
            payload: { title: 'Duplicate' },
          },
          {
            idempotencyKey: 'db-healthy-2',
            resource: 'sample_item',
            recordId: randomUUID(),
            operation: 'upsert',
            payload: { title: 'Applied despite constraint error' },
          },
        ],
      });
    expect(mixed.status).toBe(200);
    expect(mixed.body.results[0]).toMatchObject({
      idempotencyKey: 'db-constraint-1',
      status: 'failed',
      errorCode: 'SYNC_DUPLICATE_RECORD',
      version: 0,
      seq: null,
    });
    expect(mixed.body.results[0].errorMessage).not.toContain('sample_items_pkey');
    expect(mixed.body.results[1]).toMatchObject({ status: 'applied' });
    const healthy = await pool.query(
      "SELECT count(*)::int AS count FROM sample_items WHERE title = 'Applied despite constraint error'",
    );
    expect(healthy.rows[0].count).toBe(1);

    const transient = await http()
      .post(`${base}/sync/push`)
      .set(auth)
      .send({
        changes: [
          {
            idempotencyKey: 'db-transient-1',
            resource: 'test_constraint_item',
            recordId: transientRecordId,
            operation: 'upsert',
            payload: { title: 'Retry me' },
          },
        ],
      });
    expect(transient.status).toBe(500);
  });
});
