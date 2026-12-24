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

  const signIn = async (sub: string): Promise<{ accessToken: string; user: { tenantId: string } }> => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/tenant/auth/apple')
      .send({ identityToken: sub });
    expect(res.status).toBe(200);
    return res.body;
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

  it('scopes CRUD to the current tenant and returns 404 for cross-tenant access', async () => {
    const tenantA = await signIn('apple-sub-a');
    const tenantB = await signIn('apple-sub-b');
    expect(tenantA.user.tenantId).not.toBe(tenantB.user.tenantId);

    const create = await request(app.getHttpServer())
      .post('/api/v1/sample-items')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({ title: 'Tenant A item', content: 'secret' });
    expect(create.status).toBe(201);
    expect(create.body.tenantId).toBe(tenantA.user.tenantId);
    const itemId = create.body.id as string;

    const listA = await request(app.getHttpServer())
      .get('/api/v1/sample-items')
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    expect(listA.status).toBe(200);
    expect(listA.body.data).toHaveLength(1);
    expect(listA.body.total).toBe(1);

    const listB = await request(app.getHttpServer())
      .get('/api/v1/sample-items')
      .set('Authorization', `Bearer ${tenantB.accessToken}`);
    expect(listB.status).toBe(200);
    expect(listB.body.data).toHaveLength(0);

    const headersB = { Authorization: `Bearer ${tenantB.accessToken}` };
    expect(
      (await request(app.getHttpServer()).get(`/api/v1/sample-items/${itemId}`).set(headersB)).status,
    ).toBe(404);
    expect(
      (await request(app.getHttpServer()).patch(`/api/v1/sample-items/${itemId}`).set(headersB).send({ title: 'hijack' }))
        .status,
    ).toBe(404);
    expect((await request(app.getHttpServer()).delete(`/api/v1/sample-items/${itemId}`).set(headersB)).status).toBe(404);

    const updateA = await request(app.getHttpServer())
      .patch(`/api/v1/sample-items/${itemId}`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({ title: 'Renamed' });
    expect(updateA.status).toBe(200);
    expect(updateA.body.title).toBe('Renamed');

    const deleteA = await request(app.getHttpServer())
      .delete(`/api/v1/sample-items/${itemId}`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    expect(deleteA.status).toBe(204);
  });

  it('persists sample.created in the outbox with the created item', async () => {
    const tenantA = await signIn('apple-sub-a');
    const create = await request(app.getHttpServer())
      .post('/api/v1/sample-items')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({ title: 'Outbox item' });
    expect(create.status).toBe(201);

    const messages = await pool.query(
      `SELECT topic, payload FROM nest_outbox.messages WHERE topic = 'sample.created'`,
    );
    expect(messages.rows).toHaveLength(1);
    expect(messages.rows[0].payload).toMatchObject({
      sampleItemId: create.body.id,
      tenantId: tenantA.user.tenantId,
      title: 'Outbox item',
    });
  });
});
