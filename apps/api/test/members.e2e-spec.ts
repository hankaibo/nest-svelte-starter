import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TokenService } from '@nestjs/authentication';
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

interface SignedIn {
  accessToken: string;
  refreshToken: string;
  user: { id: string; displayName: string | null };
}

describe('tenant members and last-owner protection (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let tokenService: TokenService;

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  /**
   * Creates the user identity and mints a token pair directly. This spec needs dozens of
   * identities, far more than the 10/min Sign in with Apple rate limit allows from one IP;
   * the sign-in endpoint itself is covered by test/tenant-auth.e2e-spec.ts.
   */
  const signIn = async (sub: string): Promise<SignedIn> => {
    const inserted = await pool.query('INSERT INTO users (display_name) VALUES ($1) RETURNING id', [sub]);
    const userId = inserted.rows[0].id as string;
    await pool.query(
      "INSERT INTO user_identities (user_id, provider, provider_subject, email) VALUES ($1, 'apple', $2, $3)",
      [userId, sub, `${sub}@example.com`],
    );
    const pair = await tokenService.issue(userId, { method: 'apple' });
    return { accessToken: pair.accessToken, refreshToken: pair.refreshToken, user: { id: userId, displayName: sub } };
  };

  const createTenant = async (accessToken: string, name: string): Promise<string> => {
    const res = await http().post('/api/v1/tenants').set(auth(accessToken)).send({ name });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  /** Adds an existing user to a tenant directly (member joins are Part B). */
  const addMember = async (tenantId: string, userId: string, role: 'owner' | 'admin' | 'member'): Promise<void> => {
    await pool.query('INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1, $2, $3)', [
      tenantId,
      userId,
      role,
    ]);
  };

  const ownersOf = async (tenantId: string): Promise<string[]> => {
    const res = await pool.query(
      "SELECT user_id FROM memberships WHERE tenant_id = $1 AND role = 'owner' AND status = 'active'",
      [tenantId],
    );
    return res.rows.map((row: { user_id: string }) => row.user_id);
  };

  const auditActions = async (tenantId: string): Promise<string[]> => {
    const res = await pool.query('SELECT action FROM audit_events WHERE tenant_id = $1 ORDER BY created_at, id', [
      tenantId,
    ]);
    return res.rows.map((row: { action: string }) => row.action);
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
    tokenService = app.get(TokenService);
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('enforces tenant roles: member reads, admin manages non-owners, owner manages everyone', async () => {
    const owner = await signIn('apple-sub-owner');
    const admin = await signIn('apple-sub-admin');
    const member = await signIn('apple-sub-member');
    const outsider = await signIn('apple-sub-outsider');
    const tenantId = await createTenant(owner.accessToken, 'Role Lab');
    await addMember(tenantId, admin.user.id, 'admin');
    await addMember(tenantId, member.user.id, 'member');
    const membersUrl = `/api/v1/tenants/${tenantId}/members`;

    // Non-member sees the same 404 as a non-existent tenant.
    const outsiderList = await http().get(membersUrl).set(auth(outsider.accessToken));
    expect(outsiderList.status).toBe(404);
    expect(outsiderList.body.message).toBe('Tenant not found');

    // Any active member can list members.
    const listed = await http().get(membersUrl).set(auth(member.accessToken));
    expect(listed.status).toBe(200);
    expect(
      (listed.body as { userId: string; role: string }[])
        .map((m) => [m.userId, m.role])
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
    ).toEqual(
      [
        [owner.user.id, 'owner'],
        [admin.user.id, 'admin'],
        [member.user.id, 'member'],
      ].sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
    );

    // Members cannot change roles or remove people.
    const memberPatch = await http()
      .patch(`${membersUrl}/${admin.user.id}`)
      .set(auth(member.accessToken))
      .send({ role: 'owner' });
    expect(memberPatch.status).toBe(403);
    expect(memberPatch.body.message).toBe('Requires the admin role');
    expect((await http().delete(`${membersUrl}/${admin.user.id}`).set(auth(member.accessToken))).status).toBe(403);
    // Members cannot rename the tenant either; admins cannot rename, only owners.
    expect(
      (await http().patch(`/api/v1/tenants/${tenantId}`).set(auth(member.accessToken)).send({ name: 'Nope' })).status,
    ).toBe(403);
    const adminRename = await http()
      .patch(`/api/v1/tenants/${tenantId}`)
      .set(auth(admin.accessToken))
      .send({ name: 'Nope' });
    expect(adminRename.status).toBe(403);
    expect(adminRename.body.message).toBe('Requires the owner role');

    // Admin rules: cannot touch an owner, cannot grant owner, works on admin/member.
    const adminTouchOwner = await http()
      .patch(`${membersUrl}/${owner.user.id}`)
      .set(auth(admin.accessToken))
      .send({ role: 'member' });
    expect(adminTouchOwner.status).toBe(403);
    expect(adminTouchOwner.body.message).toBe('Only owners can manage owners');
    expect((await http().delete(`${membersUrl}/${owner.user.id}`).set(auth(admin.accessToken))).status).toBe(403);
    const adminSelfPromote = await http()
      .patch(`${membersUrl}/${admin.user.id}`)
      .set(auth(admin.accessToken))
      .send({ role: 'owner' });
    expect(adminSelfPromote.status).toBe(403);
    expect(adminSelfPromote.body.message).toBe('Only owners can grant the owner role');
    const adminPatchMember = await http()
      .patch(`${membersUrl}/${member.user.id}`)
      .set(auth(admin.accessToken))
      .send({ role: 'admin' });
    expect(adminPatchMember.status).toBe(200);
    expect(adminPatchMember.body).toMatchObject({ userId: member.user.id, role: 'admin' });
    const adminRemoveMember = await http().delete(`${membersUrl}/${member.user.id}`).set(auth(admin.accessToken));
    expect(adminRemoveMember.status).toBe(204);
    const removeAgain = await http().delete(`${membersUrl}/${member.user.id}`).set(auth(admin.accessToken));
    expect(removeAgain.status).toBe(404);
    expect(removeAgain.body.message).toBe('Member not found');

    // Owner renames and promotes/demotes freely.
    const renamed = await http()
      .patch(`/api/v1/tenants/${tenantId}`)
      .set(auth(owner.accessToken))
      .send({ name: 'Role Lab Renamed' });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ id: tenantId, name: 'Role Lab Renamed' });
    const ownerPromotesAdmin = await http()
      .patch(`${membersUrl}/${admin.user.id}`)
      .set(auth(owner.accessToken))
      .send({ role: 'owner' });
    expect(ownerPromotesAdmin.status).toBe(200);
    expect(ownerPromotesAdmin.body.role).toBe('owner');
  });

  it('applies role changes and removals on the very next request without re-login', async () => {
    const owner = await signIn('apple-sub-owner-fresh');
    const target = await signIn('apple-sub-target-fresh');
    const tenantId = await createTenant(owner.accessToken, 'Freshness');
    await addMember(tenantId, target.user.id, 'member');
    const membersUrl = `/api/v1/tenants/${tenantId}/members`;

    // Promoted: the token issued before the promotion (identity only) now satisfies admin routes.
    const before = await http()
      .patch(`${membersUrl}/${target.user.id}`)
      .set(auth(target.accessToken))
      .send({ role: 'member' });
    expect(before.status).toBe(403);
    expect(
      (await http().patch(`${membersUrl}/${target.user.id}`).set(auth(owner.accessToken)).send({ role: 'admin' })).status,
    ).toBe(200);
    const asAdmin = await http()
      .patch(`${membersUrl}/${target.user.id}`)
      .set(auth(target.accessToken))
      .send({ role: 'member' });
    expect(asAdmin.status).toBe(200);

    // Demoted back to member: admin route is 403 again with the same token.
    const demoted = await http()
      .patch(`${membersUrl}/${owner.user.id}`)
      .set(auth(target.accessToken))
      .send({ role: 'member' });
    expect(demoted.status).toBe(403);

    // Removed: tenant routes are 404, but the identity token and refresh keep working.
    expect((await http().delete(`${membersUrl}/${target.user.id}`).set(auth(owner.accessToken))).status).toBe(204);
    const afterRemoval = await http().get(membersUrl).set(auth(target.accessToken));
    expect(afterRemoval.status).toBe(404);
    const refreshed = await http()
      .post('/api/v1/tenant/auth/token/refresh')
      .send({ refreshToken: target.refreshToken });
    expect(refreshed.status).toBe(200);
    const stillRemoved = await http().get(membersUrl).set(auth(refreshed.body.accessToken as string));
    expect(stillRemoved.status).toBe(404);
    const me = await http().get('/api/v1/tenant/auth/me').set(auth(refreshed.body.accessToken as string));
    expect(me.status).toBe(200);
    const tenants = await http().get('/api/v1/tenants').set(auth(refreshed.body.accessToken as string));
    expect(tenants.status).toBe(200);
    expect(tenants.body).toEqual([]);
  });

  it('never lets the last owner be demoted or removed and writes no audit for refusals', async () => {
    const owner = await signIn('apple-sub-last-owner');
    const tenantId = await createTenant(owner.accessToken, 'Last Owner');
    const membersUrl = `/api/v1/tenants/${tenantId}/members`;

    const selfDemote = await http()
      .patch(`${membersUrl}/${owner.user.id}`)
      .set(auth(owner.accessToken))
      .send({ role: 'admin' });
    expect(selfDemote.status).toBe(409);
    expect(selfDemote.body.message).toBe('Tenant must keep at least one owner');
    const selfRemove = await http().delete(`${membersUrl}/${owner.user.id}`).set(auth(owner.accessToken));
    expect(selfRemove.status).toBe(409);
    expect(selfRemove.body.message).toBe('Tenant must keep at least one owner');

    expect(await ownersOf(tenantId)).toEqual([owner.user.id]);
    expect(await auditActions(tenantId)).toEqual(['tenant.created']);

    // With a second owner the operations become legal.
    const second = await signIn('apple-sub-second-owner');
    await addMember(tenantId, second.user.id, 'owner');
    const demoteSecond = await http()
      .patch(`${membersUrl}/${second.user.id}`)
      .set(auth(owner.accessToken))
      .send({ role: 'member' });
    expect(demoteSecond.status).toBe(200);
    expect(demoteSecond.body.role).toBe('member');
    expect(await ownersOf(tenantId)).toEqual([owner.user.id]);
    expect(await auditActions(tenantId)).toEqual(['tenant.created', 'member.role_changed']);
  });

  it('returns the audit trail to admin+ only, newest first, honoring ?limit', async () => {
    const owner = await signIn('apple-sub-audit-owner');
    const admin = await signIn('apple-sub-audit-admin');
    const member = await signIn('apple-sub-audit-member');
    const tenantId = await createTenant(owner.accessToken, 'Audit Trail');
    await addMember(tenantId, admin.user.id, 'admin');
    await addMember(tenantId, member.user.id, 'member');
    const auditUrl = `/api/v1/tenants/${tenantId}/audit-events`;

    expect((await http().get(auditUrl).set(auth(member.accessToken))).status).toBe(403);

    await http().patch(`/api/v1/tenants/${tenantId}`).set(auth(owner.accessToken)).send({ name: 'Audit Renamed' });
    await http().patch(`/api/v1/tenants/${tenantId}/members/${member.user.id}`).set(auth(admin.accessToken)).send({ role: 'admin' });
    // Refused: last-owner demotion must not append an audit row.
    expect(
      (await http().patch(`/api/v1/tenants/${tenantId}/members/${owner.user.id}`).set(auth(admin.accessToken)).send({ role: 'member' }))
        .status,
    ).toBe(403);
    await http().delete(`/api/v1/tenants/${tenantId}/members/${member.user.id}`).set(auth(admin.accessToken));

    const listed = await http().get(auditUrl).set(auth(admin.accessToken));
    expect(listed.status).toBe(200);
    expect((listed.body as { action: string }[]).map((e) => e.action)).toEqual([
      'member.removed',
      'member.role_changed',
      'tenant.renamed',
      'tenant.created',
    ]);
    expect(listed.body[2]).toMatchObject({
      tenantId,
      actorId: owner.user.id,
      data: { from: 'Audit Trail', to: 'Audit Renamed' },
    });
    expect(listed.body[1]).toMatchObject({
      actorId: admin.user.id,
      data: { userId: member.user.id, role: 'admin' },
    });

    const limited = await http().get(`${auditUrl}?limit=1`).set(auth(owner.accessToken));
    expect(limited.status).toBe(200);
    expect(limited.body).toHaveLength(1);
    expect(limited.body[0].action).toBe('member.removed');

    const invalid = await http().get(`${auditUrl}?limit=0`).set(auth(owner.accessToken));
    expect(invalid.status).toBe(400);
  });

  it('serializes concurrent demotions of two owners across 10 tenants (one succeeds, one is refused)', async () => {
    const first = await signIn('apple-sub-race-a');
    const second = await signIn('apple-sub-race-b');
    const tenantIds = Array.from({ length: 10 }, (_, i) => `Race ${i}`);

    const results = await Promise.all(
      tenantIds.map(async (name) => {
        const tenantId = await createTenant(first.accessToken, name);
        await addMember(tenantId, second.user.id, 'owner');
        const url = `/api/v1/tenants/${tenantId}/members`;
        const [a, b] = await Promise.all([
          http().patch(`${url}/${first.user.id}`).set(auth(second.accessToken)).send({ role: 'admin' }),
          http().patch(`${url}/${second.user.id}`).set(auth(first.accessToken)).send({ role: 'admin' }),
        ]);
        const rejected = a.status === 200 ? b : a;
        return {
          statuses: [a.status, b.status].sort((x, y) => x - y),
          rejectedMessage: rejected.body.message as string | undefined,
          owners: await ownersOf(tenantId),
          audit: await auditActions(tenantId),
        };
      }),
    );

    for (const result of results) {
      // Both requests pass TenantGuard while still owners when they race at the tenant lock,
      // so the loser gets the last-owner conflict (409). If the winner commits before the
      // loser's TenantGuard reads its membership, the loser is already an admin trying to
      // manage an owner and is refused with 403 instead.
      expect(result.statuses).toHaveLength(2);
      expect(result.statuses[0]).toBe(200);
      expect([403, 409]).toContain(result.statuses[1]);
      expect(result.rejectedMessage).toBe(
        result.statuses[1] === 409 ? 'Tenant must keep at least one owner' : 'Only owners can manage owners',
      );
      expect(result.owners).toHaveLength(1);
      expect(result.audit).toEqual(['tenant.created', 'member.role_changed']);
    }
  });

  it('lets exactly one of two opposing owner operations win across 10 tenants', async () => {
    const ada = await signIn('apple-sub-ada');
    const bob = await signIn('apple-sub-bob');
    const cat = await signIn('apple-sub-cat');
    const tenantIds = Array.from({ length: 10 }, (_, i) => `Opposing ${i}`);

    const results = await Promise.all(
      tenantIds.map(async (name) => {
        const tenantId = await createTenant(ada.accessToken, name);
        await addMember(tenantId, bob.user.id, 'owner');
        await addMember(tenantId, cat.user.id, 'owner');
        const url = `/api/v1/tenants/${tenantId}/members`;
        // Ada removes Bob while Bob demotes Ada. Whoever commits second has lost the right to act.
        const [remove, demote] = await Promise.all([
          http().delete(`${url}/${bob.user.id}`).set(auth(ada.accessToken)),
          http().patch(`${url}/${ada.user.id}`).set(auth(bob.accessToken)).send({ role: 'admin' }),
        ]);
        return {
          statuses: [remove.status, demote.status],
          owners: await ownersOf(tenantId),
        };
      }),
    );

    for (const result of results) {
      const successCount = result.statuses.filter((status) => status >= 200 && status < 300).length;
      expect(successCount).toBe(1);
      expect(result.owners.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('is isolated per tenant for the same multi-tenant user', async () => {
    const owner = await signIn('apple-sub-multi');
    const tenantA = await createTenant(owner.accessToken, 'Multi A');
    const tenantB = await createTenant(owner.accessToken, 'Multi B');
    const work = await signIn('apple-sub-multi-worker');
    await addMember(tenantA, work.user.id, 'member');
    await addMember(tenantB, work.user.id, 'admin');

    const list = await http().get('/api/v1/tenants').set(auth(work.accessToken));
    expect(list.status).toBe(200);
    expect(
      (list.body as { id: string; role: string }[])
        .map((t) => [t.id, t.role])
        .sort((a, b) => a[0]!.localeCompare(b[0]!)),
    ).toEqual(
      [
        [tenantA, 'member'],
        [tenantB, 'admin'],
      ].sort((a, b) => a[0]!.localeCompare(b[0]!)),
    );

    // Same token: admin of B but only member of A.
    const membersA = `/api/v1/tenants/${tenantA}/members`;
    const membersB = `/api/v1/tenants/${tenantB}/members`;
    const promoteInA = await http()
      .patch(`${membersA}/${work.user.id}`)
      .set(auth(work.accessToken))
      .send({ role: 'owner' });
    expect(promoteInA.status).toBe(403);
    const promoteInB = await http()
      .patch(`${membersB}/${work.user.id}`)
      .set(auth(work.accessToken))
      .send({ role: 'member' });
    expect(promoteInB.status).toBe(200);
  });
});