import { error, fail, isHttpError, isRedirect, json } from '@sveltejs/kit';
import type { ActionFailure } from '@sveltejs/kit';
import { ApiError, errorMessage } from './client.js';

export type ApiFailure = { message: string; errors?: Record<string, string> };

const GENERIC_LOAD_MESSAGE = '服务器开小差了，请稍后再试';
const GENERIC_JSON_MESSAGE = 'Internal server error';

type NormalizedFailure = { status: number; message: string; errors?: Record<string, string> };

/** Keep 4xx API errors verbatim; replace upstream 5xx / network-failure text with safe copy. */
function normalizeApiFailure(cause: ApiError, genericMessage: string): NormalizedFailure {
	if (cause.status === 0) {
		return { status: 502, message: errorMessage(cause) };
	}
	if (cause.status < 400 || cause.status > 499) {
		return { status: 500, message: genericMessage };
	}
	return {
		status: cause.status,
		message: cause.message,
		...(cause.errors ? { errors: cause.errors } : {})
	};
}

/** Never swallow SvelteKit's own control-flow exceptions in a broad try/catch. */
function rethrowSvelteKitError(cause: unknown): void {
	if (isRedirect(cause) || isHttpError(cause)) {
		throw cause;
	}
}

/** For `load`: turn an ApiError into an SvelteKit HttpError rendered by `+error.svelte`. */
export function toLoadError(cause: unknown): never {
	rethrowSvelteKitError(cause);
	if (cause instanceof ApiError) {
		const failure = normalizeApiFailure(cause, GENERIC_LOAD_MESSAGE);
		error(failure.status, failure.errors ? errorMessage(cause) : failure.message);
	}
	error(500, GENERIC_LOAD_MESSAGE);
}

/** For form actions: keep 4xx on the current page with field errors; upstream/unexpected errors hit `+error.svelte`. */
export function toActionFailure(cause: unknown): ActionFailure<ApiFailure> {
	rethrowSvelteKitError(cause);
	if (!(cause instanceof ApiError)) {
		toLoadError(cause);
	}
	const failure = normalizeApiFailure(cause, GENERIC_LOAD_MESSAGE);
	if (failure.status >= 500) {
		toLoadError(cause);
	}
	return fail(failure.status, {
		message: failure.message,
		...(failure.errors ? { errors: failure.errors } : {})
	});
}

/** For `+server`: return the same error envelope shape as the NestJS API. */
export function toJsonError(cause: unknown): Response {
	rethrowSvelteKitError(cause);
	if (!(cause instanceof ApiError)) {
		return json({ statusCode: 500, message: GENERIC_JSON_MESSAGE }, { status: 500 });
	}
	const failure = normalizeApiFailure(cause, GENERIC_JSON_MESSAGE);
	return json(
		{
			statusCode: failure.status,
			message: failure.message,
			...(failure.errors ? { errors: failure.errors } : {})
		},
		{ status: failure.status }
	);
}
