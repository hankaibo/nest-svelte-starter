import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminAuthApi } from './admin-auth';
import { clearAdminToken, getAdminToken } from './admin-token';

describe('adminAuthApi', () => {
	afterEach(() => {
		clearAdminToken();
		vi.unstubAllGlobals();
	});

	it('signs in with email and password and stores the admin token in sessionStorage', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				new Response(
					JSON.stringify({
						accessToken: 'admin.jwt.token',
						user: {
							id: '11111111-1111-4111-8111-111111111111',
							email: 'admin@example.com',
							displayName: 'Admin',
							disabledAt: null,
							createdAt: '2026-01-01T00:00:00.000Z'
						}
					}),
					{ status: 200 }
				)
			)
		);
		vi.stubGlobal('fetch', fetchMock);

		const result = await adminAuthApi.signIn({
			email: 'admin@example.com',
			password: 'correct horse battery'
		});

		expect(result.accessToken).toBe('admin.jwt.token');
		expect(getAdminToken()).toBe('admin.jwt.token');
		expect(sessionStorage.getItem('admin_access_token')).toBe('admin.jwt.token');
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('/api/v1/admin/auth/sign-in');
		expect(init.method).toBe('POST');
		expect(init.credentials).toBeUndefined();
		expect(init.body).toBe(
			JSON.stringify({ email: 'admin@example.com', password: 'correct horse battery' })
		);
	});

	it('reads the current admin with the Bearer token', async () => {
		sessionStorage.setItem('admin_access_token', 'admin.jwt.token');
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				new Response(
					JSON.stringify({
						id: '11111111-1111-4111-8111-111111111111',
						email: 'admin@example.com',
						displayName: null,
						disabledAt: null,
						createdAt: '2026-01-01T00:00:00.000Z'
					}),
					{ status: 200 }
				)
			)
		);
		vi.stubGlobal('fetch', fetchMock);

		const me = await adminAuthApi.me();
		expect(me.email).toBe('admin@example.com');
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/v1/admin/auth/me',
			expect.objectContaining({
				method: 'GET',
				headers: expect.objectContaining({ Authorization: 'Bearer admin.jwt.token' })
			})
		);
	});

	it('clears the local token on signOut', () => {
		sessionStorage.setItem('admin_access_token', 'admin.jwt.token');
		adminAuthApi.signOut();
		expect(getAdminToken()).toBeNull();
	});

	it('clears the token when /admin/auth/me responds 401', async () => {
		sessionStorage.setItem('admin_access_token', 'expired.token');
		vi.stubGlobal(
			'fetch',
			vi.fn(() =>
				Promise.resolve(new Response(JSON.stringify({ statusCode: 401 }), { status: 401 }))
			)
		);

		await expect(adminAuthApi.me()).rejects.toMatchObject({ status: 401 });
		expect(getAdminToken()).toBeNull();
	});
});
