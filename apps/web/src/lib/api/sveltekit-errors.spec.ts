import { describe, expect, it } from 'vitest';
import { isActionFailure, isHttpError } from '@sveltejs/kit';
import { ApiError } from './client';
import { toActionFailure, toJsonError, toLoadError } from './sveltekit-errors';

describe('toLoadError()', () => {
	it('preserves 4xx status and shows field errors', () => {
		const cause = new ApiError('Validation failed', 422, { title: '标题不能为空' });
		const caught = (() => {
			try {
				toLoadError(cause);
			} catch (error) {
				return error;
			}
		})();

		expect(isHttpError(caught, 422)).toBe(true);
		if (isHttpError(caught, 422)) {
			expect(caught.body.message).toBe('标题不能为空');
		}
	});

	it('maps network failures to 502', () => {
		const caught = (() => {
			try {
				toLoadError(new ApiError('无法连接到 API 服务，请确认后端已启动', 0));
			} catch (error) {
				return error;
			}
		})();

		expect(isHttpError(caught, 502)).toBe(true);
		if (isHttpError(caught, 502)) {
			expect(caught.body.message).toContain('无法连接到 API 服务');
		}
	});

	it('hides details for unexpected errors', () => {
		const caught = (() => {
			try {
				toLoadError(new Error('secret internal stack'));
			} catch (error) {
				return error;
			}
		})();

		expect(isHttpError(caught, 500)).toBe(true);
		if (isHttpError(caught, 500)) {
			expect(caught.body.message).not.toContain('secret internal stack');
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

	it('throws a 500 HttpError for unexpected errors instead of swallowing them', () => {
		const caught = (() => {
			try {
				toActionFailure(new Error('secret internal stack'));
			} catch (error) {
				return error;
			}
		})();

		expect(isHttpError(caught, 500)).toBe(true);
	});
});

describe('toJsonError()', () => {
	it('returns the backend error envelope for ApiError', async () => {
		const response = toJsonError(
			new ApiError('Validation failed', 422, { title: '标题不能为空' })
		);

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

	it('hides details for unexpected errors', async () => {
		const response = toJsonError(new Error('secret internal stack'));

		expect(response.status).toBe(500);
		await expect(response.json()).resolves.toEqual({
			statusCode: 500,
			message: 'Internal server error'
		});
	});
});
