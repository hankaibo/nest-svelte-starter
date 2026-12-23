import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { ApiError } from './client';

function createEvent(fetchImpl: typeof fetch, cookie = '') {
	return {
		url: new URL('https://admin.example.com/dashboard'),
		request: new Request('https://admin.example.com/dashboard', {
			headers: cookie ? { cookie } : {}
		}),
		fetch: vi.fn(fetchImpl)
	} as unknown as RequestEvent & { fetch: ReturnType<typeof vi.fn> };
}

describe('serverApi()', () => {
	afterEach(() => {
		vi.resetModules();
		vi.doUnmock('$app/env/public');
	});

	it('calls event.fetch with same-origin API base by default', async () => {
		const { serverApi } = await import('./server');
		const event = createEvent(() => Promise.resolve(new Response(JSON.stringify({ ok: true }))));

		await expect(serverApi<{ ok: boolean }>(event, '/health')).resolves.toEqual({ ok: true });
		expect(event.fetch).toHaveBeenCalledWith(
			'/api/v1/health',
			expect.objectContaining({ method: 'GET', credentials: 'include' })
		);
	});

	it('forwards cookie and origin for absolute cross-origin API base', async () => {
		vi.doMock('$app/env/public', () => ({ PUBLIC_API_BASE: 'https://api.example.com/api/v1' }));
		const { serverApi } = await import('./server');
		const event = createEvent(
			() => Promise.resolve(new Response(JSON.stringify({ id: '1', title: 'ok' }))),
			'__Host-sid=abc'
		);

		await serverApi(event, '/notes/1', { method: 'PATCH', body: { title: 'ok' } });

		expect(event.fetch).toHaveBeenCalledWith(
			'https://api.example.com/api/v1/notes/1',
			expect.objectContaining({
				method: 'PATCH',
				credentials: 'include',
				headers: expect.objectContaining({
					cookie: '__Host-sid=abc',
					origin: 'https://admin.example.com',
					'content-type': 'application/json'
				}),
				body: JSON.stringify({ title: 'ok' })
			})
		);
	});

	it('preserves caller-supplied cookie and origin headers', async () => {
		vi.doMock('$app/env/public', () => ({ PUBLIC_API_BASE: 'https://api.example.com/api/v1' }));
		const { serverApi } = await import('./server');
		const event = createEvent(
			() => Promise.resolve(new Response(JSON.stringify({ ok: true }))),
			'__Host-sid=abc'
		);

		await serverApi(event, '/notes', {
			method: 'POST',
			headers: { cookie: 'custom=1', origin: 'https://custom.example.com' }
		});

		expect(event.fetch).toHaveBeenCalledWith(
			'https://api.example.com/api/v1/notes',
			expect.objectContaining({
				headers: expect.objectContaining({
					cookie: 'custom=1',
					origin: 'https://custom.example.com'
				})
			})
		);
	});

	it('turns backend error envelopes into ApiError', async () => {
		const { serverApi } = await import('./server');
		const { ApiError: ApiErrorClass } = await import('./client');
		const event = createEvent(() =>
			Promise.resolve(
				new Response(
					JSON.stringify({
						statusCode: 422,
						message: 'Validation failed',
						errors: { title: '必填' }
					}),
					{ status: 422 }
				)
			)
		);

		const error = await serverApi(event, '/notes', { method: 'POST', body: {} }).catch(
			(caught: unknown) => caught
		);

		expect(error).toBeInstanceOf(ApiErrorClass);
		expect((error as ApiError).status).toBe(422);
		expect((error as ApiError).errors).toEqual({ title: '必填' });
	});

	it('returns undefined on 204', async () => {
		const { serverApi } = await import('./server');
		const event = createEvent(() => Promise.resolve(new Response(null, { status: 204 })));

		await expect(serverApi<void>(event, '/notes/1', { method: 'DELETE' })).resolves.toBeUndefined();
	});

	it('maps fetch failure to ApiError with status 0', async () => {
		const { serverApi } = await import('./server');
		const { ApiError: ApiErrorClass } = await import('./client');
		const event = createEvent(() => Promise.reject(new TypeError('fetch failed')));

		const error = await serverApi(event, '/health').catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ApiErrorClass);
		expect((error as ApiError).status).toBe(0);
	});

	it('rethrows AbortError unchanged', async () => {
		const { serverApi } = await import('./server');
		const abort = new DOMException('aborted', 'AbortError');
		const event = createEvent(() => Promise.reject(abort));

		const error = await serverApi(event, '/health').catch((caught: unknown) => caught);
		expect(error).toBe(abort);
	});
});
