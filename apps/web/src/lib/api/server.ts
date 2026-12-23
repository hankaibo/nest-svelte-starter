import type { RequestEvent } from '@sveltejs/kit';
import { API_BASE, ApiError, parseApiResponse } from './client.js';

export interface ServerApiOptions {
	method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
	body?: unknown;
	headers?: HeadersInit;
}

const isAbsoluteApiBase = /^https?:\/\//.test(API_BASE);

/**
 * Server-side counterpart of `api()` for `load`, form actions and `+server` handlers.
 * Uses SvelteKit's enhanced `event.fetch`; for cross-origin `PUBLIC_API_BASE` it
 * explicitly forwards the session cookie and the browser Origin for CSRF checks.
 *
 * Limitation: SvelteKit's `event.fetch` only propagates `set-cookie` for same-origin
 * (or internal) requests. When `PUBLIC_API_BASE` is absolute cross-origin, do NOT use
 * `serverApi` for login/logout/refresh — use the browser `api()` or the same-origin
 * `/api/v1` gateway so the session cookie can be set on the browser.
 */
export async function serverApi<T>(
	event: RequestEvent,
	path: string,
	options: ServerApiOptions = {}
): Promise<T> {
	const { method = 'GET', body, headers } = options;
	const requestHeaders: Record<string, string> = {};
	if (headers) {
		new Headers(headers).forEach((value, key) => {
			requestHeaders[key] = value;
		});
	}
	if (body !== undefined) {
		requestHeaders['content-type'] = 'application/json';
	}
	if (isAbsoluteApiBase) {
		const cookie = event.request.headers.get('cookie');
		if (cookie && !requestHeaders['cookie']) {
			requestHeaders['cookie'] = cookie;
		}
		if (method !== 'GET' && !requestHeaders['origin']) {
			requestHeaders['origin'] = event.url.origin;
		}
	}

	let response: Response;
	try {
		response = await event.fetch(`${API_BASE}${path}`, {
			method,
			credentials: 'include',
			...(Object.keys(requestHeaders).length > 0 ? { headers: requestHeaders } : {}),
			body: body === undefined ? undefined : JSON.stringify(body)
		});
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') {
			throw error;
		}
		throw new ApiError('无法连接到 API 服务，请确认后端已启动', 0);
	}

	return parseApiResponse<T>(response);
}
