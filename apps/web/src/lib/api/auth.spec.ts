import { afterEach, describe, expect, it, vi } from 'vitest';
import { authApi } from './auth';

describe('authApi avatar', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('uploads the avatar as the file field', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				new Response(JSON.stringify({ avatarKey: 'a.png', avatarUrl: '/a.png' }), { status: 200 })
			)
		);
		vi.stubGlobal('fetch', fetchMock);

		const file = new File(['png'], 'avatar.png', { type: 'image/png' });
		const result = await authApi.uploadAvatar(file);

		expect(result.avatarKey).toBe('a.png');
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('/api/v1/users/me/avatar');
		expect(init.method).toBe('POST');
		expect(init.headers).toBeUndefined();
		const form = init.body as FormData;
		expect(form.get('file')).toBe(file);
	});

	it('removes the avatar', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				new Response(JSON.stringify({ avatarKey: null, avatarUrl: null }), { status: 200 })
			)
		);
		vi.stubGlobal('fetch', fetchMock);

		await authApi.removeAvatar();

		expect(fetchMock).toHaveBeenCalledWith(
			'/api/v1/users/me/avatar',
			expect.objectContaining({ method: 'DELETE', credentials: 'include' })
		);
	});
});
