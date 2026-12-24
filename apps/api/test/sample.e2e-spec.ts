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

describe('sample-item tenant isolation (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;

  /** Signs in with Apple and creates a fresh tenant owned by that user. */
  const signInWithTenant = async (
    sub: string,
    tenantName: string,
  ): Promise<{ accessToken: string; user: { id: string }; tenantId: string }> => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/tenant/auth/apple')
      .send({ identityToken: sub });
    expect(res.status).toBe(200);
    const { accessToken, user } = res.body;
    const tenant = await request(app.getHttpServer())
      .post('/api/v1/tenants')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ name: tenantName });
    expect(tenant.status).toBe(201);
    return { accessToken, user, tenantId: tenant.body.id };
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

  it('scopes CRUD to the tenant in the path and returns 404 for cross-tenant access', async () => {
    const tenantA = await signInWithTenant('apple-sub-a', 'Tenant A');
    const tenantB = await signInWithTenant('apple-sub-b', 'Tenant B');
    expect(tenantA.tenantId).not.toBe(tenantB.tenantId);

    const baseA = `/api/v1/tenants/${tenantA.tenantId}/sample-items`;
    const baseB = `/api/v1/tenants/${tenantB.tenantId}/sample-items`;
    const headersA = { Authorization: `Bearer ${tenantA.accessToken}` };
    const headersB = { Authorization: `Bearer ${tenantB.accessToken}` };

    const create = await request(app.getHttpServer())
      .post(baseA)
      .set(headersA)
      .send({ title: 'Tenant A item', content: 'secret' });
    expect(create.status).toBe(201);
    expect(create.body.tenantId).toBe(tenantA.tenantId);
    const itemId = create.body.id as string;

    const listA = await request(app.getHttpServer()).get(baseA).set(headersA);
    expect(listA.status).toBe(200);
    expect(listA.body.data).toHaveLength(1);
    expect(listA.body.total).toBe(1);

    const listB = await request(app.getHttpServer()).get(baseB).set(headersB);
    expect(listB.status).toBe(200);
    expect(listB.body.data).toHaveLength(0);

    // Tenant B calling tenant A's path is indistinguishable from a tenant that does not exist.
    const foreignList = await request(app.getHttpServer()).get(baseA).set(headersB);
    expect(foreignList.status).toBe(404);
    expect(foreignList.body.message).toBe('Tenant not found');
    expect((await request(app.getHttpServer()).get(`${baseA}/${itemId}`).set(headersB)).status).toBe(404);
    expect(
      (await request(app.getHttpServer()).patch(`${baseA}/${itemId}`).set(headersB).send({ title: 'hijack' })).status,
    ).toBe(404);
    expect((await request(app.getHttpServer()).delete(`${baseA}/${itemId}`).set(headersB)).status).toBe(404);
    // Even B's own tenant path cannot reach A's item.
    expect((await request(app.getHttpServer()).get(`${baseB}/${itemId}`).set(headersB)).status).toBe(404);

    const malformed = await request(app.getHttpServer()).get('/api/v1/tenants/not-a-uuid/sample-items').set(headersA);
    expect(malformed.status).toBe(404);

    const updateA = await request(app.getHttpServer())
      .patch(`${baseA}/${itemId}`)
      .set(headersA)
      .send({ title: 'Renamed' });
    expect(updateA.status).toBe(200);
    expect(updateA.body.title).toBe('Renamed');

    const deleteA = await request(app.getHttpServer()).delete(`${baseA}/${itemId}`).set(headersA);
    expect(deleteA.status).toBe(204);
  });

  it('keeps the legacy tenant-less /sample-items route unmapped', async () => {
    const tenantA = await signInWithTenant('apple-sub-legacy', 'Legacy');
    const res = await request(app.getHttpServer())
      .get('/api/v1/sample-items')
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    expect(res.status).toBe(404);
  });

  it('persists sample.created in the outbox with the created item', async () => {
    const tenantA = await signInWithTenant('apple-sub-outbox', 'Outbox tenant');
    const create = await request(app.getHttpServer())
      .post(`/api/v1/tenants/${tenantA.tenantId}/sample-items`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({ title: 'Outbox item' });
    expect(create.status).toBe(201);

    const messages = await pool.query(
      `SELECT topic, payload FROM nest_outbox.messages WHERE topic = 'sample.created'`,
    );
    expect(messages.rows).toHaveLength(1);
    expect(messages.rows[0].payload).toMatchObject({
      sampleItemId: create.body.id,
      tenantId: tenantA.tenantId,
      title: 'Outbox item',
    });
  });
});