import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandleServerError } from '@sveltejs/kit/hooks';

describe('hooks.server handleError', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.doUnmock('$app/env/private');
		vi.resetModules();
	});

	it('preserves expected app error messages', async () => {
		vi.doMock('$app/env/private', () => ({ API_PROXY_TARGET: 'http://localhost:4100' }));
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
		vi.doMock('$app/env/private', () => ({ API_PROXY_TARGET: 'http://localhost:4100' }));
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
});
