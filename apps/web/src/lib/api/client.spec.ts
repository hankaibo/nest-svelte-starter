import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, apiUpload, errorMessage, parseApiResponse } from './client';
import { clearAdminToken, getAdminToken } from './admin-token';

describe('api()', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		clearAdminToken();
	});

	it('returns parsed JSON on success without credentials', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }))
		);
		vi.stubGlobal('fetch', fetchMock);

		const result = await api<{ ok: boolean }>('/health');

		expect(result).toEqual({ ok: true });
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('/api/v1/health');
		expect(init.method).toBe('GET');
		expect(init.credentials).toBeUndefined();
	});

	it('injects the admin Bearer token when one is stored', async () => {
		sessionStorage.setItem('admin_access_token', 'admin.jwt.token');
		const fetchMock = vi.fn(() =>
			Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }))
		);
		vi.stubGlobal('fetch', fetchMock);

		await api('/admin/auth/me');

		expect(fetchMock).toHaveBeenCalledWith(
			'/api/v1/admin/auth/me',
			expect.objectContaining({
				method: 'GET',
				headers: { Authorization: 'Bearer admin.jwt.token' }
			})
		);
	});

	it('sets the content-type header for JSON bodies', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }))
		);
		vi.stubGlobal('fetch', fetchMock);

		await api('/notes', { method: 'POST', body: { title: 'x' } });

		const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
	});

	it('returns undefined for 204 responses', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
		);

		await expect(api<void>('/notes/1', { method: 'DELETE' })).resolves.toBeUndefined();
	});

	it('turns the error envelope into an ApiError with field errors', async () => {
		const body = JSON.stringify({
			statusCode: 422,
			message: 'Validation failed',
			errors: { title: '标题不能为空' }
		});
		vi.stubGlobal(
			'fetch',
			vi.fn(() => Promise.resolve(new Response(body, { status: 422 })))
		);

		const error = await api('/notes', { method: 'POST', body: { title: '' } }).catch(
			(caught: unknown) => caught
		);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).status).toBe(422);
		expect((error as ApiError).errors).toEqual({ title: '标题不能为空' });
		expect(errorMessage(error)).toBe('标题不能为空');
	});

	it('clears the stored admin token when the API answers 401', async () => {
		sessionStorage.setItem('admin_access_token', 'expired.token');
		vi.stubGlobal(
			'fetch',
			vi.fn(() =>
				Promise.resolve(new Response(JSON.stringify({ statusCode: 401 }), { status: 401 }))
			)
		);

		await expect(api('/admin/auth/me')).rejects.toMatchObject({ status: 401 });
		expect(getAdminToken()).toBeNull();
	});

	it('maps network failures to a friendly ApiError', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() => Promise.reject(new TypeError('fetch failed')))
		);

		await expect(api('/health')).rejects.toMatchObject({ status: 0 });
	});
});

describe('apiUpload()', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		clearAdminToken();
	});

	it('posts FormData without setting Content-Type and without credentials', async () => {
		const form = new FormData();
		form.append('file', new File(['png'], 'avatar.png', { type: 'image/png' }));
		const fetchMock = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })));
		vi.stubGlobal('fetch', fetchMock);

		await apiUpload('/files', form);

		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('/api/v1/files');
		expect(init.method).toBe('POST');
		expect(init.credentials).toBeUndefined();
		expect(init.headers).toEqual({});
		expect(init.body).toBe(form);
	});

	it('injects the admin Bearer token on FormData uploads', async () => {
		sessionStorage.setItem('admin_access_token', 'admin.jwt.token');
		const form = new FormData();
		form.append('file', new File(['png'], 'avatar.png', { type: 'image/png' }));
		const fetchMock = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })));
		vi.stubGlobal('fetch', fetchMock);

		await apiUpload('/files', form);

		const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(init.headers).toEqual({ Authorization: 'Bearer admin.jwt.token' });
	});

	it('turns a 415 error envelope into an ApiError', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				new Response(JSON.stringify({ statusCode: 415, message: 'Unsupported file type' }), {
					status: 415
				})
			)
		);
		vi.stubGlobal('fetch', fetchMock);

		const error = await apiUpload('/files', new FormData()).catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).status).toBe(415);
		expect(errorMessage(error)).toBe('Unsupported file type');
	});
});

describe('parseApiResponse()', () => {
	it('returns parsed JSON on 200', async () => {
		const response = new Response(JSON.stringify({ ok: true }), { status: 200 });
		await expect(parseApiResponse<{ ok: boolean }>(response)).resolves.toEqual({ ok: true });
	});

	it('returns undefined on 204', async () => {
		const response = new Response(null, { status: 204 });
		await expect(parseApiResponse<void>(response)).resolves.toBeUndefined();
	});

	it('throws ApiError with field errors on 422', async () => {
		const response = new Response(
			JSON.stringify({
				statusCode: 422,
				message: 'Validation failed',
				errors: { title: '标题不能为空' }
			}),
			{ status: 422 }
		);
		const error = await parseApiResponse(response).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).status).toBe(422);
		expect((error as ApiError).errors).toEqual({ title: '标题不能为空' });
		expect(errorMessage(error)).toBe('标题不能为空');
	});

	it('joins array messages into one ApiError message', async () => {
		const response = new Response(JSON.stringify({ message: ['第一行', '第二行'] }), {
			status: 400
		});
		const error = await parseApiResponse(response).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).message).toBe('第一行，第二行');
	});

	it('shows the string message from a 400 schema validation envelope without field errors', async () => {
		const message = 'name: Invalid string: must contain at least 1 character(s)';
		const response = new Response(
			JSON.stringify({
				statusCode: 400,
				message,
				path: '/api/v1/tenants',
				timestamp: new Date().toISOString()
			}),
			{ status: 400 }
		);
		const error = await parseApiResponse(response).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).status).toBe(400);
		expect((error as ApiError).errors).toBeUndefined();
		expect(errorMessage(error)).toBe(message);
	});

	it('replaces 5xx upstream payloads with a generic message', async () => {
		const response = new Response(
			JSON.stringify({
				statusCode: 500,
				message: 'Failed query: select "password_hash" from "platform_admins"'
			}),
			{ status: 500 }
		);
		const error = await parseApiResponse(response).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).status).toBe(500);
		expect((error as ApiError).message).toBe('服务暂时不可用，请稍后重试');
		expect(errorMessage(error)).toBe('服务暂时不可用，请稍后重试');
	});

	it('falls back to a generic message for non-JSON error responses', async () => {
		const response = new Response('<html>Bad Gateway</html>', {
			status: 502,
			headers: { 'content-type': 'text/html' }
		});
		const error = await parseApiResponse(response).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ApiError);
		expect((error as ApiError).status).toBe(502);
		expect((error as ApiError).message).toBe('服务暂时不可用，请稍后重试');
	});
});
