import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandleClientError } from '@sveltejs/kit/hooks';

describe('hooks.client handleError', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('preserves expected app error messages', async () => {
		const { handleError } = await import('./hooks.client');
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

		const result = await handleError({
			kind: 'app',
			error: { status: 404, message: '页面不存在' },
			event: { url: new URL('https://admin.example.com/dashboard') }
		} as Parameters<HandleClientError>[0]);

		expect(result).toEqual({ message: '页面不存在' });
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it('hides unexpected client errors and logs them', async () => {
		const { handleError } = await import('./hooks.client');
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

		const result = await handleError({
			kind: 'unknown',
			error: new Error('secret internal stack'),
			event: { url: new URL('https://admin.example.com/dashboard') }
		} as Parameters<HandleClientError>[0]);

		expect(result).toEqual({ message: '页面加载失败，请稍后再试' });
		expect(errorSpy).toHaveBeenCalledOnce();
	});
});
