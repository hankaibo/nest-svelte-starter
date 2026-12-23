import { error, fail, json } from '@sveltejs/kit';
import type { ActionFailure } from '@sveltejs/kit';
import { ApiError, errorMessage } from './client.js';

export type ApiFailure = { message: string; errors?: Record<string, string> };

const GENERIC_LOAD_MESSAGE = '服务器开小差了，请稍后再试';
const GENERIC_JSON_MESSAGE = 'Internal server error';

function normalizedStatus(status: number): number {
	if (status >= 400 && status <= 499) return status;
	return status === 0 ? 502 : 500;
}

function failureFrom(cause: ApiError): ApiFailure {
	return { message: cause.message, ...(cause.errors ? { errors: cause.errors } : {}) };
}

/** For `load`: turn an ApiError into an SvelteKit HttpError rendered by `+error.svelte`. */
export function toLoadError(cause: unknown): never {
	if (cause instanceof ApiError) {
		error(normalizedStatus(cause.status), errorMessage(cause));
	}
	error(500, GENERIC_LOAD_MESSAGE);
}

/** For form actions: keep the user on the page with message + field errors; unexpected errors hit `+error.svelte`. */
export function toActionFailure(cause: unknown): ActionFailure<ApiFailure> {
	if (!(cause instanceof ApiError)) {
		toLoadError(cause);
	}
	return fail(normalizedStatus(cause.status), failureFrom(cause));
}

/** For `+server`: return the same error envelope shape as the NestJS API. */
export function toJsonError(cause: unknown): Response {
	if (!(cause instanceof ApiError)) {
		return json({ statusCode: 500, message: GENERIC_JSON_MESSAGE }, { status: 500 });
	}
	const status = normalizedStatus(cause.status);
	return json({ statusCode: status, ...failureFrom(cause) }, { status });
}
