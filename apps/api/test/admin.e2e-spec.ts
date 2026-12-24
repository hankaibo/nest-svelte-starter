import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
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
const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'correct horse battery';

describe('platform admin management (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let adminToken: string;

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
      'INSERT INTO platform_admins (email, password_hash, display_name) VALUES ($1, $2, $3)',
      [ADMIN_EMAIL, passwordHash, 'Admin'],
    );
    const signIn = await request(app.getHttpServer())
      .post('/api/v1/admin/auth/sign-in')
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(signIn.status).toBe(200);
    adminToken = signIn.body.accessToken;
    const me = await request(app.getHttpServer())
      .get('/api/v1/admin/auth/me')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(ADMIN_EMAIL);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('rejects tenant tokens and accepts admin tokens on /admin/*', async () => {
    const tenantSignIn = await request(app.getHttpServer())
      .post('/api/v1/tenant/auth/apple')
      .send({ identityToken: 'apple-sub-admin-check' });
    expect(tenantSignIn.status).toBe(200);

    const withTenant = await request(app.getHttpServer())
      .get('/api/v1/admin/tenants')
      .set('Authorization', `Bearer ${tenantSignIn.body.accessToken}`);
    expect(withTenant.status).toBe(401);

    const withAdmin = await request(app.getHttpServer())
      .get('/api/v1/admin/tenants')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(withAdmin.status).toBe(200);
    expect(withAdmin.body.total).toBe(1);

    const health = await request(app.getHttpServer())
      .get('/api/v1/admin/health')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');
  });

  it('lists tenants and users, reads detail and toggles status', async () => {
    const tenantSignIn = await request(app.getHttpServer())
      .post('/api/v1/tenant/auth/apple')
      .send({ identityToken: 'apple-sub-manage' });
    expect(tenantSignIn.status).toBe(200);
    const { user, accessToken } = tenantSignIn.body;
    const auth = { Authorization: `Bearer ${adminToken}` };

    const tenants = await request(app.getHttpServer()).get('/api/v1/admin/tenants').set(auth);
    expect(tenants.status).toBe(200);
    expect(tenants.body.data[0].id).toBe(user.tenantId);

    const tenantDetail = await request(app.getHttpServer())
      .get(`/api/v1/admin/tenants/${user.tenantId}`)
      .set(auth);
    expect(tenantDetail.status).toBe(200);
    expect(tenantDetail.body.members).toHaveLength(1);
    expect(tenantDetail.body.members[0].userId).toBe(user.id);

    const users = await request(app.getHttpServer()).get('/api/v1/admin/users').set(auth);
    expect(users.status).toBe(200);
    expect(users.body.data[0].id).toBe(user.id);

    const userDetail = await request(app.getHttpServer())
      .get(`/api/v1/admin/users/${user.id}`)
      .set(auth);
    expect(userDetail.status).toBe(200);
    expect(userDetail.body.identities[0]).toMatchObject({ provider: 'apple', providerSubject: 'apple-sub-manage' });

    const disableUser = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${user.id}/status`)
      .set(auth)
      .send({ disabled: true });
    expect(disableUser.status).toBe(200);
    expect(disableUser.body).toEqual({ disabled: true });
    const blocked = await request(app.getHttpServer())
      .get('/api/v1/tenant/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(blocked.status).toBe(401);

    const enableUser = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${user.id}/status`)
      .set(auth)
      .send({ disabled: false });
    expect(enableUser.status).toBe(200);

    const disableTenant = await request(app.getHttpServer())
      .patch(`/api/v1/admin/tenants/${user.tenantId}/status`)
      .set(auth)
      .send({ status: 'disabled' });
    expect(disableTenant.status).toBe(200);
    expect(disableTenant.body.status).toBe('disabled');
    const blockedTenant = await request(app.getHttpServer())
      .get('/api/v1/tenant/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(blockedTenant.status).toBe(401);

    const enableTenant = await request(app.getHttpServer())
      .patch(`/api/v1/admin/tenants/${user.tenantId}/status`)
      .set(auth)
      .send({ status: 'active' });
    expect(enableTenant.status).toBe(200);
    expect(enableTenant.body.status).toBe('active');
  });
});
