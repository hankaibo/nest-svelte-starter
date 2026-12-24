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
			status: 'active',
			plan: 'pro',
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
			status: 'disabled',
			plan: 'pro',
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
