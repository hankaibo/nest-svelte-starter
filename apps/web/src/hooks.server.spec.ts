import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandleServerError } from '@sveltejs/kit/hooks';

describe('hooks.server handleError', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.doUnmock('$app/env/private');
		vi.resetModules();
	});

	it('preserves expected app error messages', async () => {
		vi.doMock('$app/env/private', () => ({ API_PROXY_TARGET: 'http://localhost:3000' }));
		const { handleError } = (await import('./hooks.server')) as {
			handleError: HandleServerError;
		};
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

		const result = await handleError({
			kind: 'app',
			error: { status: 422, message: '标题不能为空' },
			event: { url: new URL('https://admin.example.com/dashboard') }
		} as Parameters<HandleServerError>[0]);

		expect(result).toEqual({ message: '标题不能为空' });
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it('hides unexpected error details and logs them', async () => {
		vi.doMock('$app/env/private', () => ({ API_PROXY_TARGET: 'http://localhost:3000' }));
		const { handleError } = (await import('./hooks.server')) as {
			handleError: HandleServerError;
		};
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

		const result = await handleError({
			kind: 'unknown',
			error: new Error('secret internal stack'),
			event: { url: new URL('https://admin.example.com/dashboard') }
		} as Parameters<HandleServerError>[0]);

		expect(result).toEqual({ message: '服务器开小差了，请稍后再试' });
		expect(errorSpy).toHaveBeenCalledOnce();
	});

	it('rejects disallowed proxy methods and oversized requests before calling upstream', async () => {
		vi.doMock('$app/env/private', () => ({ API_PROXY_TARGET: 'http://localhost:3000' }));
		const { handle } = (await import('./hooks.server')) as {
			handle: (input: unknown) => Promise<Response>;
		};
		const fetchSpy = vi.spyOn(globalThis, 'fetch');

		const trace = await handle({
			event: {
				request: new Request('https://admin.example.com/api/v1/test', { method: 'PROPFIND' }),
				url: new URL('https://admin.example.com/api/v1/test')
			},
			resolve: vi.fn()
		});
		expect(trace.status).toBe(405);

		const huge = await handle({
			event: {
				request: new Request('https://admin.example.com/api/v1/test', {
					method: 'POST',
					headers: { 'content-length': String(11 * 1024 * 1024) }
				}),
				url: new URL('https://admin.example.com/api/v1/test')
			},
			resolve: vi.fn()
		});
		expect(huge.status).toBe(413);
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('forwards allowed requests to the configured API target and strips hop-by-hop headers', async () => {
		vi.doMock('$app/env/private', () => ({ API_PROXY_TARGET: 'http://localhost:3000' }));
		const { handle } = (await import('./hooks.server')) as {
			handle: (input: unknown) => Promise<Response>;
		};
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			new Response('{"ok":true}', {
				status: 200,
				headers: { 'content-type': 'application/json', 'set-cookie': 'a=b; Path=/' }
			})
		);

		const response = await handle({
			event: {
				request: new Request('https://admin.example.com/api/v1/health?full=1', {
					method: 'POST',
					headers: {
						authorization: 'Bearer token',
						connection: 'keep-alive',
						'content-type': 'application/json'
					},
					body: '{"x":1}'
				}),
				url: new URL('https://admin.example.com/api/v1/health?full=1')
			},
			resolve: vi.fn()
		});
		expect(response.status).toBe(200);
		expect(response.headers.get('set-cookie')).toContain('a=b');
		const [target, init] = fetchSpy.mock.calls[0] as [URL, RequestInit];
		expect(String(target)).toBe('http://localhost:3000/api/v1/health?full=1');
		expect(init.method).toBe('POST');
		expect(new Headers(init.headers).get('authorization')).toBe('Bearer token');
		expect(new Headers(init.headers).has('connection')).toBe(false);
		expect(init.signal).toBeInstanceOf(AbortSignal);
	});

	it('maps upstream network failures to 502', async () => {
		vi.doMock('$app/env/private', () => ({ API_PROXY_TARGET: 'http://localhost:3000' }));
		const { handle } = (await import('./hooks.server')) as {
			handle: (input: unknown) => Promise<Response>;
		};
		vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('connect ECONNREFUSED'));

		const response = await handle({
			event: {
				request: new Request('https://admin.example.com/api/v1/health'),
				url: new URL('https://admin.example.com/api/v1/health')
			},
			resolve: vi.fn()
		});
		expect(response.status).toBe(502);
	});
});
