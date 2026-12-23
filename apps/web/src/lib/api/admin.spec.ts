import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApi } from './admin';

describe('adminApi', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('lists users with trimmed search params', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				new Response(JSON.stringify({ items: [], total: 0, page: 1, limit: 20, pageCount: 0 }), {
					status: 200
				})
			)
		);
		vi.stubGlobal('fetch', fetchMock);

		await adminApi.listUsers({ page: 2, limit: 10, search: '  alice  ' });

		expect(fetchMock).toHaveBeenCalledWith(
			'/api/v1/admin/users?page=2&limit=10&search=alice',
			expect.objectContaining({ method: 'GET', credentials: 'include' })
		);
	});

	it('updates roles', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(new Response(JSON.stringify({ id: 'u1', roles: ['admin'] }), { status: 200 }))
		);
		vi.stubGlobal('fetch', fetchMock);

		await adminApi.updateRoles('u1', { roles: ['admin', 'user'] });

		expect(fetchMock).toHaveBeenCalledWith(
			'/api/v1/admin/users/u1/roles',
			expect.objectContaining({
				method: 'PATCH',
				credentials: 'include',
				body: JSON.stringify({ roles: ['admin', 'user'] })
			})
		);
	});

	it('updates status', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				new Response(JSON.stringify({ id: 'u1', disabledAt: '2026-01-01' }), { status: 200 })
			)
		);
		vi.stubGlobal('fetch', fetchMock);

		await adminApi.setStatus('u1', { disabled: true });

		expect(fetchMock).toHaveBeenCalledWith(
			'/api/v1/admin/users/u1/status',
			expect.objectContaining({
				method: 'PATCH',
				credentials: 'include',
				body: JSON.stringify({ disabled: true })
			})
		);
	});
});
