import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApi } from './admin';
import type { AdminTenantDetail, AdminTenantUser, AdminUserDetail, Tenant } from './types';

describe('adminApi', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('lists tenants with trimmed search params', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				new Response(
					JSON.stringify({
						data: [
							{
								id: '11111111-1111-4111-8111-111111111111',
								name: 'Demo',
								slug: 'demo',
								kind: 'team',
								status: 'active',
								plan: 'pro',
								createdAt: '2026-01-01T00:00:00.000Z',
								updatedAt: '2026-01-01T00:00:00.000Z'
							}
						],
						total: 1,
						page: 2,
						limit: 10,
						hasNextPage: false
					}),
					{ status: 200 }
				)
			)
		);
		vi.stubGlobal('fetch', fetchMock);

		const result = await adminApi.listTenants({ page: 2, limit: 10, search: '  demo  ' });

		expect(result.data[0].id).toBe('11111111-1111-4111-8111-111111111111');
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/v1/admin/tenants?page=2&limit=10&search=demo',
			expect.objectContaining({ method: 'GET' })
		);
	});

	it('reads a tenant with its members', async () => {
		const tenant: AdminTenantDetail = {
			id: '11111111-1111-4111-8111-111111111111',
			name: 'Demo',
			slug: 'demo',
			kind: 'team',
			status: 'active',
			plan: 'pro',
			planSource: 'manual',
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: '2026-01-01T00:00:00.000Z',
			members: []
		};
		const fetchMock = vi.fn(() =>
			Promise.resolve(new Response(JSON.stringify(tenant), { status: 200 }))
		);
		vi.stubGlobal('fetch', fetchMock);

		const result = await adminApi.getTenant(tenant.id);

		expect(result.id).toBe(tenant.id);
		expect(fetchMock).toHaveBeenCalledWith(`/api/v1/admin/tenants/${tenant.id}`, expect.anything());
	});

	it('reads a tenant user with identity and tenant memberships', async () => {
		const user: AdminUserDetail = {
			id: '22222222-2222-4222-8222-222222222222',
			displayName: 'Owner',
			avatarKey: null,
			avatarUrl: null,
			disabledAt: null,
			createdAt: '2026-01-01T00:00:00.000Z',
			tenantCount: 2,
			identities: [{ provider: 'apple', providerSubject: 'sub-1', email: 'owner@example.com' }],
			memberships: [
				{
					id: '33333333-3333-4333-8333-333333333333',
					tenantId: '11111111-1111-4111-8111-111111111111',
					tenantName: 'Demo',
					tenantSlug: 'demo-abc123',
					role: 'owner',
					status: 'active',
					createdAt: '2026-01-01T00:00:00.000Z'
				}
			]
		};
		const fetchMock = vi.fn(() =>
			Promise.resolve(new Response(JSON.stringify(user), { status: 200 }))
		);
		vi.stubGlobal('fetch', fetchMock);

		const result = await adminApi.getUser(user.id);

		expect(result.memberships[0].tenantName).toBe('Demo');
		expect(result.tenantCount).toBe(2);
		expect(fetchMock).toHaveBeenCalledWith(`/api/v1/admin/users/${user.id}`, expect.anything());
	});

	it('updates tenant status', async () => {
		const tenant: Tenant = {
			id: '11111111-1111-4111-8111-111111111111',
			name: 'Demo',
			slug: 'demo',
			kind: 'team',
			status: 'disabled',
			plan: 'pro',
			planSource: 'manual',
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: '2026-01-02T00:00:00.000Z'
		};
		const fetchMock = vi.fn(() =>
			Promise.resolve(new Response(JSON.stringify(tenant), { status: 200 }))
		);
		vi.stubGlobal('fetch', fetchMock);

		const result = await adminApi.setTenantStatus(tenant.id, { status: 'disabled' });

		expect(result.id).toBe(tenant.id);
		const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(init.method).toBe('PATCH');
		expect(init.body).toBe(JSON.stringify({ status: 'disabled' }));
	});

	it('reads plans, tenant entitlements and usage', async () => {
		const plans = [
			{
				code: 'free',
				name: '免费版',
				limits: {
					storageBytes: 209715200,
					aiMonthlyTokens: 50000,
					aiMonthlyCalls: 200,
					storesMax: 1,
					membersMax: 5
				},
				active: true
			}
		];
		const entitlements = {
			plan: 'free',
			limits: plans[0].limits,
			overrides: [{ key: 'storageBytes', value: 1024, note: 'beta', expiresAt: null }]
		};
		const usage = {
			plan: 'free',
			periodEnd: '2027-01-01T00:00:00.000Z',
			storage: { usedBytes: 10, limitBytes: 1024 },
			ai: { month: '2026-12', tokens: 1, calls: 2, limitTokens: 50000, limitCalls: 200 }
		};
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response(JSON.stringify(plans), { status: 200 }))
			.mockResolvedValueOnce(new Response(JSON.stringify(entitlements), { status: 200 }))
			.mockResolvedValueOnce(new Response(JSON.stringify(usage), { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const id = '11111111-1111-4111-8111-111111111111';

		expect((await adminApi.listPlans())[0].code).toBe('free');
		expect((await adminApi.getTenantEntitlements(id)).overrides[0].value).toBe(1024);
		expect((await adminApi.getTenantUsage(id)).storage.usedBytes).toBe(10);

		expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/admin/plans');
		expect(fetchMock.mock.calls[1][0]).toBe(`/api/v1/admin/tenants/${id}/entitlements`);
		expect(fetchMock.mock.calls[2][0]).toBe(`/api/v1/admin/tenants/${id}/usage`);
	});

	it('changes a tenant plan and replaces quota overrides with PUT bodies', async () => {
		const id = '11111111-1111-4111-8111-111111111111';
		const tenant: Tenant = {
			id,
			name: 'Demo',
			slug: 'demo',
			kind: 'team',
			status: 'active',
			plan: 'pro',
			planSource: 'manual',
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: '2026-01-02T00:00:00.000Z'
		};
		const updated = {
			plan: 'pro',
			limits: {
				storageBytes: 4096,
				aiMonthlyTokens: 2000000,
				aiMonthlyCalls: 2000,
				storesMax: 5,
				membersMax: 30
			},
			overrides: [{ key: 'storageBytes', value: 4096, note: null, expiresAt: null }]
		};
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response(JSON.stringify(tenant), { status: 200 }))
			.mockResolvedValueOnce(new Response(JSON.stringify(updated), { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);

		const planResult = await adminApi.setTenantPlan(id, { plan: 'pro' });
		expect(planResult.plan).toBe('pro');
		const [planUrl, planInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(planUrl).toBe(`/api/v1/admin/tenants/${id}/plan`);
		expect(planInit.method).toBe('PUT');
		expect(planInit.body).toBe(JSON.stringify({ plan: 'pro' }));

		const input = { overrides: [{ key: 'storageBytes' as const, value: 4096 }] };
		const overrideResult = await adminApi.replaceTenantQuotaOverrides(id, input);
		expect(overrideResult.limits.storageBytes).toBe(4096);
		const [overrideUrl, overrideInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
		expect(overrideUrl).toBe(`/api/v1/admin/tenants/${id}/quota-overrides`);
		expect(overrideInit.method).toBe('PUT');
		expect(overrideInit.body).toBe(JSON.stringify(input));
	});

	it('lists platform audit events for the admin accounts panel', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				new Response(
					JSON.stringify([
						{
							id: '33333333-3333-4333-8333-333333333333',
							actorAdminId: '11111111-1111-4111-8111-111111111111',
							actorEmail: 'admin@example.com',
							actorDisplayName: 'Admin',
							targetAdminId: '22222222-2222-4222-8222-222222222222',
							targetEmail: 'second@example.com',
							targetDisplayName: null,
							action: 'platform_admin.created',
							data: { role: 'admin' },
							createdAt: '2026-01-01T00:00:00.000Z'
						}
					]),
					{ status: 200 }
				)
			)
		);
		vi.stubGlobal('fetch', fetchMock);

		const events = await adminApi.listPlatformAuditEvents({ limit: 20 });

		expect(events[0]?.action).toBe('platform_admin.created');
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/v1/admin/admins/audit-events?limit=20',
			expect.objectContaining({ method: 'GET' })
		);
	});

	it('reads the tenant Apple subscription chain', async () => {
		const id = '11111111-1111-4111-8111-111111111111';
		const view = {
			plan: 'pro',
			planSource: 'apple_iap',
			subscription: null,
			subscriptions: []
		};
		const fetchMock = vi.fn(() =>
			Promise.resolve(new Response(JSON.stringify(view), { status: 200 }))
		);
		vi.stubGlobal('fetch', fetchMock);

		const result = await adminApi.getTenantSubscription(id);

		expect(result.planSource).toBe('apple_iap');
		expect(fetchMock).toHaveBeenCalledWith(
			`/api/v1/admin/tenants/${id}/subscription`,
			expect.anything()
		);
	});

	it('lists and sets user status', async () => {
		const user: AdminTenantUser = {
			id: '22222222-2222-4222-8222-222222222222',
			displayName: 'Owner',
			avatarKey: null,
			avatarUrl: null,
			disabledAt: null,
			createdAt: '2026-01-01T00:00:00.000Z',
			tenantCount: 1
		};
		const listFetch = vi.fn(() =>
			Promise.resolve(
				new Response(
					JSON.stringify({ data: [user], total: 1, page: 1, limit: 20, hasNextPage: false }),
					{ status: 200 }
				)
			)
		);
		vi.stubGlobal('fetch', listFetch);

		const listed = await adminApi.listUsers();
		expect(listed.data[0].id).toBe(user.id);

		const patchFetch = vi.fn(() =>
			Promise.resolve(new Response(JSON.stringify({ disabled: true }), { status: 200 }))
		);
		vi.stubGlobal('fetch', patchFetch);

		const updated = await adminApi.setUserStatus(user.id, { disabled: true });
		expect(updated.disabled).toBe(true);
		const [, init] = patchFetch.mock.calls[0] as unknown as [string, RequestInit];
		expect(init.method).toBe('PATCH');
		expect(init.body).toBe(JSON.stringify({ disabled: true }));
	});
});
