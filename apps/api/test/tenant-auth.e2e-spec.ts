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

describe('tenant auth lifecycle (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;

  const signIn = (sub: string) =>
    request(app.getHttpServer())
      .post('/api/v1/tenant/auth/apple')
      .send({ identityToken: sub });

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

  it('creates one tenant and owner membership per Apple subject across sign-ins', async () => {
    const first = await signIn('apple-sub-repeat');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      user: { role: 'owner', tenantId: expect.any(String), displayName: expect.any(String) },
    });
    expect(first.body.accessToken).toBeTruthy();
    expect(first.body.refreshToken).toBeTruthy();

    const second = await signIn('apple-sub-repeat');
    expect(second.status).toBe(200);
    expect(second.body.user.id).toBe(first.body.user.id);
    expect(second.body.user.tenantId).toBe(first.body.user.tenantId);

    const me = await request(app.getHttpServer())
      .get('/api/v1/tenant/auth/me')
      .set('Authorization', `Bearer ${first.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body).toEqual(first.body.user);

    const updated = await request(app.getHttpServer())
      .patch('/api/v1/tenant/auth/me')
      .set('Authorization', `Bearer ${first.body.accessToken}`)
      .send({ displayName: 'Renamed Owner' });
    expect(updated.status).toBe(200);
    expect(updated.body.displayName).toBe('Renamed Owner');

    const invalid = await request(app.getHttpServer()).get('/api/v1/tenant/auth/me');
    expect(invalid.status).toBe(401);
  });

  it('rotates refresh tokens, rejects reuse and revokes the family', async () => {
    const signedIn = await signIn('apple-sub-refresh');
    const firstRefresh = signedIn.body.refreshToken as string;

    const rotated = await request(app.getHttpServer())
      .post('/api/v1/tenant/auth/token/refresh')
      .send({ refreshToken: firstRefresh });
    expect(rotated.status).toBe(200);
    expect(rotated.body.accessToken).toBeTruthy();
    expect(rotated.body.refreshToken).not.toBe(firstRefresh);
    const secondRefresh = rotated.body.refreshToken as string;

    const reuse = await request(app.getHttpServer())
      .post('/api/v1/tenant/auth/token/refresh')
      .send({ refreshToken: firstRefresh });
    expect(reuse.status).toBe(401);
    const stolenFamily = await request(app.getHttpServer())
      .post('/api/v1/tenant/auth/token/refresh')
      .send({ refreshToken: secondRefresh });
    expect(stolenFamily.status).toBe(401);

    const fresh = await signIn('apple-sub-revoke');
    const revoke = await request(app.getHttpServer())
      .post('/api/v1/tenant/auth/token/revoke')
      .send({ refreshToken: fresh.body.refreshToken });
    expect(revoke.status).toBe(200);
    expect(revoke.body).toEqual({ revoked: true });
    const afterRevoke = await request(app.getHttpServer())
      .post('/api/v1/tenant/auth/token/refresh')
      .send({ refreshToken: fresh.body.refreshToken });
    expect(afterRevoke.status).toBe(401);
  });
});
