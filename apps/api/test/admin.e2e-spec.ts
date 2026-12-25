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
import { AdminAuthService } from '../src/modules/platform-admin/admin-auth.service.js';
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
const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'correct horse battery';

describe('platform admin management (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let adminToken: string;
  let adminId: string;

  const http = () => request(app.getHttpServer());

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
    const signIn = await http()
      .post('/api/v1/admin/auth/sign-in')
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(signIn.status).toBe(200);
    adminToken = signIn.body.accessToken;
    const me = await http().get('/api/v1/admin/auth/me').set('Authorization', `Bearer ${adminToken}`);
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(ADMIN_EMAIL);
    adminId = me.body.id as string;
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });


  it('manages platform admins, enforces strong passwords, locks out failures and revokes tokens', async () => {
    const auth = { Authorization: `Bearer ${adminToken}` };
    const strongPassword = 'Admin-Strong-2026!';
    const secondEmail = 'second-admin@example.com';

    // Weak passwords are rejected by the contract; strong ones create an admin.
    const weak = await http()
      .post('/api/v1/admin/admins')
      .set(auth)
      .send({ email: secondEmail, password: 'password123' });
    expect(weak.status).toBe(422);
    const created = await http()
      .post('/api/v1/admin/admins')
      .set(auth)
      .send({ email: secondEmail, password: strongPassword, displayName: 'Second' });
    expect(created.status).toBe(201);
    const secondId = created.body.id as string;
    expect(created.body).not.toHaveProperty('passwordHash');

    const listed = await http().get('/api/v1/admin/admins').set(auth);
    expect(listed.status).toBe(200);
    expect((listed.body as { id: string }[]).map((admin) => admin.id)).toEqual(
      expect.arrayContaining([adminId, secondId]),
    );

    // The last active admin cannot disable themselves or leave zero active admins.
    const selfDisable = await http()
      .patch(`/api/v1/admin/admins/${adminId}/status`)
      .set(auth)
      .send({ disabled: true });
    expect(selfDisable.status).toBe(400);

    // Sign in as the second admin directly (bypassing the sign-in IP throttle for setup).
    const secondToken = (await app.get(AdminAuthService).signIn({ email: secondEmail, password: strongPassword }))
      .accessToken;
    expect(
      (await http().get('/api/v1/admin/auth/me').set('Authorization', `Bearer ${secondToken}`)).status,
    ).toBe(200);

    // Disabling bumps tokenVersion, so the existing JWT is rejected immediately.
    const disabled = await http()
      .patch(`/api/v1/admin/admins/${secondId}/status`)
      .set(auth)
      .send({ disabled: true });
    expect(disabled.status).toBe(200);
    expect(disabled.body.disabledAt).toEqual(expect.any(String));
    expect(
      (await http().get('/api/v1/admin/auth/me').set('Authorization', `Bearer ${secondToken}`)).status,
    ).toBe(401);

    // Re-enabling allows sign-in again; resetting the password invalidates old tokens too.
    const enabled = await http()
      .patch(`/api/v1/admin/admins/${secondId}/status`)
      .set(auth)
      .send({ disabled: false });
    expect(enabled.status).toBe(200);
    expect(enabled.body.disabledAt).toBeNull();
    const reset = await http()
      .post(`/api/v1/admin/admins/${secondId}/reset-password`)
      .set(auth)
      .send({ password: 'Another-Strong-2026!' });
    expect(reset.status).toBe(201);

    // Five consecutive failures lock the account; even the right password is rejected with 429.
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const failed = await http()
        .post('/api/v1/admin/auth/sign-in')
        .send({ email: secondEmail, password: 'Wrong-Password-123!' });
      expect(failed.status).toBe(attempt === 5 ? 429 : 401);
    }
    const locked = await http()
      .post('/api/v1/admin/auth/sign-in')
      .send({ email: secondEmail, password: 'Another-Strong-2026!' });
    expect(locked.status).toBe(429);
    expect(locked.body).toMatchObject({ code: 'ADMIN_ACCOUNT_LOCKED' });

    // Changing the current admin password returns a fresh token and invalidates the old one.
    const weakChange = await http()
      .post('/api/v1/admin/auth/change-password')
      .set(auth)
      .send({ currentPassword: ADMIN_PASSWORD, newPassword: 'short' });
    expect(weakChange.status).toBe(422);
    const changed = await http()
      .post('/api/v1/admin/auth/change-password')
      .set(auth)
      .send({ currentPassword: ADMIN_PASSWORD, newPassword: 'Rotated-Admin-2026!' });
    expect(changed.status).toBe(200);
    expect(changed.body.user.email).toBe(ADMIN_EMAIL);
    expect(
      (await http().get('/api/v1/admin/auth/me').set('Authorization', `Bearer ${adminToken}`)).status,
    ).toBe(401);
    expect(
      (await http().get('/api/v1/admin/auth/me').set('Authorization', `Bearer ${changed.body.accessToken}`)).status,
    ).toBe(200);
  });

  it('rejects tenant tokens and accepts admin tokens on /admin/*', async () => {
    const tenantSignIn = await http()
      .post('/api/v1/tenant/auth/apple')
      .send({ identityToken: 'apple-sub-admin-check' });
    expect(tenantSignIn.status).toBe(200);

    const withTenant = await http()
      .get('/api/v1/admin/tenants')
      .set('Authorization', `Bearer ${tenantSignIn.body.accessToken}`);
    expect(withTenant.status).toBe(401);

    const withAdmin = await http().get('/api/v1/admin/tenants').set('Authorization', `Bearer ${adminToken}`);
    expect(withAdmin.status).toBe(200);
    // Signing in with Apple is identity-only; tenants are created explicitly.
    expect(withAdmin.body.total).toBe(0);

    const health = await http().get('/api/v1/admin/health').set('Authorization', `Bearer ${adminToken}`);
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');
  });

  it('lists users once across multiple tenants and exposes every membership', async () => {
    const tenantSignIn = await http()
      .post('/api/v1/tenant/auth/apple')
      .send({ identityToken: 'apple-sub-manage' });
    expect(tenantSignIn.status).toBe(200);
    const { user, accessToken } = tenantSignIn.body;
    const tenantAuth = { Authorization: `Bearer ${accessToken}` };
    const auth = { Authorization: `Bearer ${adminToken}` };

    const first = await http().post('/api/v1/tenants').set(tenantAuth).send({ name: 'Managed One' });
    expect(first.status).toBe(201);
    const second = await http().post('/api/v1/tenants').set(tenantAuth).send({ name: 'Managed Two' });
    expect(second.status).toBe(201);
    const tenantId = first.body.id as string;

    const tenants = await http().get('/api/v1/admin/tenants').set(auth);
    expect(tenants.status).toBe(200);
    expect(tenants.body.total).toBe(2);
    expect((tenants.body.data as { id: string }[]).map((t) => t.id)).toContain(tenantId);

    const tenantDetail = await http().get(`/api/v1/admin/tenants/${tenantId}`).set(auth);
    expect(tenantDetail.status).toBe(200);
    expect(tenantDetail.body.members).toHaveLength(1);
    expect(tenantDetail.body.members[0]).toMatchObject({ userId: user.id, role: 'owner' });

    const users = await http().get('/api/v1/admin/users').set(auth);
    expect(users.status).toBe(200);
    expect(users.body.total).toBe(1);
    expect(users.body.data).toHaveLength(1);
    expect(users.body.data[0]).toMatchObject({ id: user.id, tenantCount: 2 });
    expect(users.body.data[0].tenantId).toBeUndefined();
    expect(users.body.data[0].role).toBeUndefined();

    const userDetail = await http().get(`/api/v1/admin/users/${user.id}`).set(auth);
    expect(userDetail.status).toBe(200);
    expect(userDetail.body.identities[0]).toMatchObject({ provider: 'apple', providerSubject: 'apple-sub-manage' });
    expect(userDetail.body.tenantCount).toBe(2);
    expect(userDetail.body.tenantName).toBeUndefined();
    expect(
      (userDetail.body.memberships as { tenantId: string; tenantName: string; role: string }[])
        .map((m) => [m.tenantId, m.tenantName, m.role])
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
    ).toEqual([
      [tenantId, 'Managed One', 'owner'],
      [second.body.id, 'Managed Two', 'owner'],
    ]);

    const disableUser = await http().patch(`/api/v1/admin/users/${user.id}/status`).set(auth).send({ disabled: true });
    expect(disableUser.status).toBe(200);
    expect(disableUser.body).toEqual({ disabled: true });
    const blocked = await http().get('/api/v1/tenant/auth/me').set(tenantAuth);
    expect(blocked.status).toBe(401);

    const enableUser = await http().patch(`/api/v1/admin/users/${user.id}/status`).set(auth).send({ disabled: false });
    expect(enableUser.status).toBe(200);

    // Disabling a tenant makes it invisible to TenantGuard and to GET /tenants for its members.
    const disableTenant = await http()
      .patch(`/api/v1/admin/tenants/${tenantId}/status`)
      .set(auth)
      .send({ status: 'disabled' });
    expect(disableTenant.status).toBe(200);
    expect(disableTenant.body.status).toBe('disabled');
    const blockedTenant = await http().get(`/api/v1/tenants/${tenantId}/members`).set(tenantAuth);
    expect(blockedTenant.status).toBe(404);
    const listedAfterDisable = await http().get('/api/v1/tenants').set(tenantAuth);
    expect((listedAfterDisable.body as { id: string }[]).map((t) => t.id)).toEqual([second.body.id]);
    // Identity endpoints keep working.
    const me = await http().get('/api/v1/tenant/auth/me').set(tenantAuth);
    expect(me.status).toBe(200);

    const enableTenant = await http()
      .patch(`/api/v1/admin/tenants/${tenantId}/status`)
      .set(auth)
      .send({ status: 'active' });
    expect(enableTenant.status).toBe(200);
    expect(enableTenant.body.status).toBe('active');
    expect((await http().get(`/api/v1/tenants/${tenantId}/members`).set(tenantAuth)).status).toBe(200);
  });
});