import { describe, expect, it } from 'vitest';
import { error, isActionFailure, isHttpError, isRedirect, redirect } from '@sveltejs/kit';
import { ApiError } from './client';
import { toActionFailure, toJsonError, toLoadError } from './sveltekit-errors';

function capture(fn: () => unknown): unknown {
	try {
		fn();
	} catch (caught) {
		return caught;
	}
	return undefined;
}

describe('toLoadError()', () => {
	it('preserves 4xx status and shows field errors', () => {
		const caught = capture(() =>
			toLoadError(new ApiError('Validation failed', 422, { title: '标题不能为空' }))
		);

		expect(isHttpError(caught, 422)).toBe(true);
		if (isHttpError(caught, 422)) {
			expect(caught.body.message).toBe('标题不能为空');
		}
	});

	it.each([401, 403, 404])('preserves %i status and message', (status) => {
		const caught = capture(() => toLoadError(new ApiError('Forbidden', status)));

		expect(isHttpError(caught, status)).toBe(true);
		if (isHttpError(caught, status)) {
			expect(caught.body.message).toBe('Forbidden');
		}
	});

	it('maps network failures to 502', () => {
		const caught = capture(() =>
			toLoadError(new ApiError('无法连接到 API 服务，请确认后端已启动', 0))
		);

		expect(isHttpError(caught, 502)).toBe(true);
		if (isHttpError(caught, 502)) {
			expect(caught.body.message).toContain('无法连接到 API 服务');
		}
	});

	it.each([500, 502, 503])('hides upstream %i internals behind a generic message', (status) => {
		const caught = capture(() =>
			toLoadError(new ApiError('secret upstream stack', status, { field: 'secret' }))
		);

		expect(isHttpError(caught, 500)).toBe(true);
		if (isHttpError(caught, 500)) {
			expect(caught.body.message).toBe('服务器开小差了，请稍后再试');
			expect(caught.body.message).not.toContain('secret');
		}
	});

	it('hides details for unexpected errors', () => {
		const caught = capture(() => toLoadError(new Error('secret internal stack')));

		expect(isHttpError(caught, 500)).toBe(true);
		if (isHttpError(caught, 500)) {
			expect(caught.body.message).not.toContain('secret internal stack');
		}
	});

	it('rethrows SvelteKit redirects and expected errors unchanged', () => {
		const redirectError = capture(() => {
			try {
				redirect(303, '/login');
			} catch (caught) {
				toLoadError(caught);
			}
		});
		expect(isRedirect(redirectError)).toBe(true);

		const expected = capture(() => {
			try {
				error(403, '无权限');
			} catch (caught) {
				toLoadError(caught);
			}
		});
		expect(isHttpError(expected, 403)).toBe(true);
		if (isHttpError(expected, 403)) {
			expect(expected.body.message).toBe('无权限');
		}
	});
});

describe('toActionFailure()', () => {
	it('returns a 422 ActionFailure with message and field errors', () => {
		const result = toActionFailure(
			new ApiError('Validation failed', 422, { title: '标题不能为空' })
		);

		expect(isActionFailure(result)).toBe(true);
		expect(result.status).toBe(422);
		expect(result.data).toEqual({
			message: 'Validation failed',
			errors: { title: '标题不能为空' }
		});
	});

	it('omits errors when the API error has none', () => {
		const result = toActionFailure(new ApiError('Unauthorized', 401));

		expect(result.status).toBe(401);
		expect(result.data).toEqual({ message: 'Unauthorized' });
	});

	it.each([500, 502, 503])(
		'routes upstream %i to the error page without leaking details',
		(status) => {
			const caught = capture(() => toActionFailure(new ApiError('secret upstream stack', status)));

			expect(isHttpError(caught, 500)).toBe(true);
			if (isHttpError(caught, 500)) {
				expect(caught.body.message).not.toContain('secret');
			}
		}
	);

	it('throws a 500 HttpError for unexpected errors instead of swallowing them', () => {
		const caught = capture(() => toActionFailure(new Error('secret internal stack')));

		expect(isHttpError(caught, 500)).toBe(true);
	});

	it('rethrows SvelteKit redirects and expected errors unchanged', () => {
		const redirectError = capture(() => {
			try {
				redirect(303, '/login');
			} catch (caught) {
				toActionFailure(caught);
			}
		});
		expect(isRedirect(redirectError)).toBe(true);

		const expected = capture(() => {
			try {
				error(403, '无权限');
			} catch (caught) {
				toActionFailure(caught);
			}
		});
		expect(isHttpError(expected, 403)).toBe(true);
	});
});

describe('toJsonError()', () => {
	it('returns the backend error envelope for ApiError', async () => {
		const response = toJsonError(new ApiError('Validation failed', 422, { title: '标题不能为空' }));

		expect(response.status).toBe(422);
		await expect(response.json()).resolves.toEqual({
			statusCode: 422,
			message: 'Validation failed',
			errors: { title: '标题不能为空' }
		});
	});

	it('maps network failures to 502', async () => {
		const response = toJsonError(new ApiError('无法连接到 API 服务，请确认后端已启动', 0));

		expect(response.status).toBe(502);
		await expect(response.json()).resolves.toEqual({
			statusCode: 502,
			message: '无法连接到 API 服务，请确认后端已启动'
		});
	});

	it.each([500, 502, 503])(
		'hides upstream %i internals behind a generic message',
		async (status) => {
			const response = toJsonError(new ApiError('secret upstream stack', status));

			expect(response.status).toBe(500);
			await expect(response.json()).resolves.toEqual({
				statusCode: 500,
				message: 'Internal server error'
			});
		}
	);

	it('hides details for unexpected errors', async () => {
		const response = toJsonError(new Error('secret internal stack'));

		expect(response.status).toBe(500);
		await expect(response.json()).resolves.toEqual({
			statusCode: 500,
			message: 'Internal server error'
		});
	});

	it('rethrows SvelteKit redirects and expected errors unchanged', () => {
		const redirectError = capture(() => {
			try {
				redirect(303, '/login');
			} catch (caught) {
				toJsonError(caught);
			}
		});
		expect(isRedirect(redirectError)).toBe(true);

		const expected = capture(() => {
			try {
				error(404, '页面不存在');
			} catch (caught) {
				toJsonError(caught);
			}
		});
		expect(isHttpError(expected, 404)).toBe(true);
	});
});
