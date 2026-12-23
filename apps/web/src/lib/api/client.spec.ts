import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, errorMessage } from './client';
import { safeRedirect } from '../redirect';

describe('api()', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('returns parsed JSON on success', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }))
		);
		vi.stubGlobal('fetch', fetchMock);

		const result = await api<{ ok: boolean }>('/health');

		expect(result).toEqual({ ok: true });
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/v1/health',
			expect.objectContaining({ method: 'GET', credentials: 'include' })
		);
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

	it('maps network failures to a friendly ApiError', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() => Promise.reject(new TypeError('fetch failed')))
		);

		await expect(api('/health')).rejects.toMatchObject({ status: 0 });
	});
});

describe('safeRedirect()', () => {
	it('allows same-app paths only', () => {
		expect(safeRedirect('/dashboard')).toBe('/dashboard');
		expect(safeRedirect('/notes?page=2')).toBe('/notes?page=2');
		expect(safeRedirect('//evil.example')).toBe('/dashboard');
		expect(safeRedirect('https://evil.example')).toBe('/dashboard');
		expect(safeRedirect('javascript:alert(1)')).toBe('/dashboard');
		expect(safeRedirect(null)).toBe('/dashboard');
		expect(safeRedirect('/settings', '/')).toBe('/settings');
	});
});
