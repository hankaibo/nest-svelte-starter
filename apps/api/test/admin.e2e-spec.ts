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
  'public.platform_audit_events',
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
      'INSERT INTO platform_admins (email, password_hash, display_name, role) VALUES ($1, $2, $3, $4)',
      [ADMIN_EMAIL, passwordHash, 'Admin', 'superadmin'],
    );
    // Obtain the fixture token through the service so the HTTP sign-in IP throttle is reserved
    // for the tests that actually exercise sign-in.
    const signIn = await app
      .get(AdminAuthService)
      .signIn({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    adminToken = signIn.accessToken;
    const me = await http().get('/api/v1/admin/auth/me').set('Authorization', `Bearer ${adminToken}`);
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(ADMIN_EMAIL);
    expect(me.body.role).toBe('superadmin');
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
    expect(weak.status).toBe(400);
    const created = await http()
      .post('/api/v1/admin/admins')
      .set(auth)
      .send({ email: secondEmail, password: strongPassword, displayName: 'Second' });
    expect(created.status).toBe(201);
    const secondId = created.body.id as string;
    expect(created.body.role).toBe('admin');
    expect(created.body).not.toHaveProperty('passwordHash');

    const listed = await http().get('/api/v1/admin/admins').set(auth);
    expect(listed.status).toBe(200);
    expect((listed.body as { id: string; role: string }[]).map((admin) => [admin.id, admin.role])).toEqual(
      expect.arrayContaining([
        [adminId, 'superadmin'],
        [secondId, 'admin'],
      ]),
    );

    // The superadmin cannot disable or password-reset themselves through the governance API.
    const selfDisable = await http()
      .patch(`/api/v1/admin/admins/${adminId}/status`)
      .set(auth)
      .send({ disabled: true });
    expect(selfDisable.status).toBe(400);
    const selfReset = await http()
      .post(`/api/v1/admin/admins/${adminId}/reset-password`)
      .set(auth)
      .send({ password: 'Another-Strong-2026!' });
    expect(selfReset.status).toBe(400);

    // Sign in as the second admin directly (bypassing the sign-in IP throttle for setup).
    const secondSession = await app
      .get(AdminAuthService)
      .signIn({ email: secondEmail, password: strongPassword });
    expect(secondSession.user.role).toBe('admin');
    const secondToken = secondSession.accessToken;
    expect(
      (await http().get('/api/v1/admin/auth/me').set('Authorization', `Bearer ${secondToken}`)).status,
    ).toBe(200);
    // A regular admin cannot manage other admins (listing, creating, resetting).
    const secondAuth = { Authorization: `Bearer ${secondToken}` };
    const forbiddenList = await http().get('/api/v1/admin/admins').set(secondAuth);
    expect(forbiddenList.status).toBe(403);
    expect(forbiddenList.body).toMatchObject({ code: 'ADMIN_FORBIDDEN' });
    const forbiddenCreate = await http()
      .post('/api/v1/admin/admins')
      .set(secondAuth)
      .send({ email: 'third@example.com', password: strongPassword });
    expect(forbiddenCreate.status).toBe(403);
    const forbiddenReset = await http()
      .post(`/api/v1/admin/admins/${adminId}/reset-password`)
      .set(secondAuth)
      .send({ password: 'Another-Strong-2026!' });
    expect(forbiddenReset.status).toBe(403);
    const forbiddenAudit = await http().get('/api/v1/admin/admins/audit-events').set(secondAuth);
    expect(forbiddenAudit.status).toBe(403);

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

    // Failures always answer 401 (no lockout oracle / targeted DoS). A correct password still
    // works while locked and clears the failure state.
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const failed = await http()
        .post('/api/v1/admin/auth/sign-in')
        .send({ email: secondEmail, password: 'Wrong-Password-123!' });
      expect(failed.status).toBe(401);
      expect(failed.body).not.toHaveProperty('code');
    }
    const unknown = await http()
      .post('/api/v1/admin/auth/sign-in')
      .send({ email: 'nobody@example.com', password: 'Another-Strong-2026!' });
    expect(unknown.status).toBe(401);
    const lockedRow = await pool.query(
      'SELECT locked_until FROM platform_admins WHERE id = $1',
      [secondId],
    );
    expect(lockedRow.rows[0].locked_until).not.toBeNull();
    const correctWhileLocked = await http()
      .post('/api/v1/admin/auth/sign-in')
      .send({ email: secondEmail, password: 'Another-Strong-2026!' });
    expect(correctWhileLocked.status).toBe(200);
    const cleared = await pool.query(
      'SELECT failed_login_attempts, locked_until FROM platform_admins WHERE id = $1',
      [secondId],
    );
    expect(cleared.rows[0]).toEqual({ failed_login_attempts: 0, locked_until: null });

    // Changing the current admin password returns a fresh token and invalidates the old one.
    const weakChange = await http()
      .post('/api/v1/admin/auth/change-password')
      .set(auth)
      .send({ currentPassword: ADMIN_PASSWORD, newPassword: 'short' });
    expect(weakChange.status).toBe(400);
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

    // Governance actions are audited in platform_audit_events.
    const auditRows = await pool.query(
      'SELECT actor_admin_id, target_admin_id, action, data FROM platform_audit_events ORDER BY created_at, id',
    );
    const actions = (auditRows.rows as { action: string; target_admin_id: string }[]).map((row) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'platform_admin.created',
        'platform_admin.disabled',
        'platform_admin.enabled',
        'platform_admin.password_reset',
        'platform_admin.password_changed',
      ]),
    );
    expect(
      (auditRows.rows as { action: string; target_admin_id: string }[]).find(
        (row) => row.action === 'platform_admin.created',
      )?.target_admin_id,
    ).toBe(secondId);

    // Platform audit events are readable by superadmins with actor/target identities.
    const auditResponse = await http()
      .get('/api/v1/admin/admins/audit-events')
      .set('Authorization', `Bearer ${changed.body.accessToken}`)
      .query({ limit: 10 });
    expect(auditResponse.status).toBe(200);
    const auditEvents = auditResponse.body as {
      action: string;
      actorEmail: string;
      targetEmail: string;
    }[];
    expect(auditEvents.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'platform_admin.created',
        'platform_admin.password_reset',
        'platform_admin.password_changed',
      ]),
    );
    expect(auditEvents.every((event) => event.actorEmail === ADMIN_EMAIL)).toBe(true);
    expect(auditEvents.find((event) => event.action === 'platform_admin.created')?.targetEmail).toBe(
      secondEmail,
    );
  });

  it('serializes concurrent mutual superadmin disables so at least one active superadmin remains', async () => {
    const passwordHash = await new PasswordHasher().hash(ADMIN_PASSWORD);
    const inserted = await pool.query(
      'INSERT INTO platform_admins (email, password_hash, display_name, role) VALUES ($1, $2, $3, $4) RETURNING id',
      ['second-super@example.com', passwordHash, 'Second Super', 'superadmin'],
    );
    const secondSuperId = inserted.rows[0].id as string;
    const secondToken = (
      await app.get(AdminAuthService).signIn({ email: 'second-super@example.com', password: ADMIN_PASSWORD })
    ).accessToken;

    const [a, b] = await Promise.all([
      http()
        .patch(`/api/v1/admin/admins/${secondSuperId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ disabled: true }),
      http()
        .patch(`/api/v1/admin/admins/${adminId}/status`)
        .set('Authorization', `Bearer ${secondToken}`)
        .send({ disabled: true }),
    ]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses[0]).toBe(200);
    expect([401, 409]).toContain(statuses[1]);
    const active = await pool.query(
      "SELECT count(*)::int AS count FROM platform_admins WHERE role = 'superadmin' AND disabled_at IS NULL",
    );
    expect(active.rows[0].count).toBeGreaterThanOrEqual(1);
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