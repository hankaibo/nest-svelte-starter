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

const jwtPayload = (token: string): Record<string, unknown> =>
  JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;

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

  it('creates one user identity per Apple subject without creating a tenant', async () => {
    const first = await signIn('apple-sub-repeat');
    expect(first.status).toBe(200);
    expect(first.body.user).toMatchObject({ displayName: expect.any(String) });
    expect(first.body.user.tenantId).toBeUndefined();
    expect(first.body.user.role).toBeUndefined();
    expect(first.body.accessToken).toBeTruthy();
    expect(first.body.refreshToken).toBeTruthy();

    // Access token is identity-only: no tenant claims that could go stale after role changes.
    const claims = jwtPayload(first.body.accessToken as string);
    expect(claims.sub).toBe(first.body.user.id);
    expect(claims.tenantId).toBeUndefined();
    expect(claims.role).toBeUndefined();
    expect(claims.claims).toBeUndefined();

    const second = await signIn('apple-sub-repeat');
    expect(second.status).toBe(200);
    expect(second.body.user.id).toBe(first.body.user.id);

    const auth = { Authorization: `Bearer ${first.body.accessToken}` };
    const before = await request(app.getHttpServer()).get('/api/v1/tenants').set(auth);
    expect(before.status).toBe(200);
    expect(before.body).toEqual([]);

    const created = await request(app.getHttpServer()).post('/api/v1/tenants').set(auth).send({ name: 'Danna Flagship' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Danna Flagship', role: 'owner' });
    expect(created.body.slug).toMatch(/^danna-flagship-[0-9a-f]{6}$/);

    const after = await request(app.getHttpServer()).get('/api/v1/tenants').set(auth);
    expect(after.status).toBe(200);
    expect(after.body).toEqual([created.body]);

    const me = await request(app.getHttpServer()).get('/api/v1/tenant/auth/me').set(auth);
    expect(me.status).toBe(200);
    expect(me.body).toEqual(first.body.user);

    const updated = await request(app.getHttpServer())
      .patch('/api/v1/tenant/auth/me')
      .set(auth)
      .send({ displayName: 'Renamed Owner' });
    expect(updated.status).toBe(200);
    expect(updated.body.displayName).toBe('Renamed Owner');

    const invalid = await request(app.getHttpServer()).get('/api/v1/tenant/auth/me');
    expect(invalid.status).toBe(401);
  });

  it('rejects tenant creation with an invalid body as 400', async () => {
    const signedIn = await signIn('apple-sub-invalid');
    const res = await request(app.getHttpServer())
      .post('/api/v1/tenants')
      .set('Authorization', `Bearer ${signedIn.body.accessToken}`)
      .send({ name: '   ' });
    expect(res.status).toBe(400);
    expect(res.body.statusCode).toBe(400);
    expect(typeof res.body.message).toBe('string');
    expect(res.body.message.length).toBeGreaterThan(0);
    expect(res.body).not.toHaveProperty('errors');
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
