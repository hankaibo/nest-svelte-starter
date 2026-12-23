import type { Handle, HandleServerError } from '@sveltejs/kit/hooks';
import { API_PROXY_TARGET } from '$app/env/private';

/**
 * Same-origin API gateway for the built Node server (and `vite preview`).
 * In `vite dev` the Vite proxy takes care of `/api`, so this only runs in
 * production-like runs. Keeping the browser on one origin means cookies and
 * CSRF checks behave exactly as they do behind a reverse proxy.
 */
const API_TARGET = API_PROXY_TARGET;

const HOP_BY_HOP = new Set([
	'connection',
	'keep-alive',
	'proxy-authenticate',
	'proxy-authorization',
	'te',
	'trailer',
	'transfer-encoding',
	'upgrade',
	'host',
	'content-length',
	'accept-encoding'
]);

export const handle: Handle = async ({ event, resolve }) => {
	if (!event.url.pathname.startsWith('/api/')) {
		return resolve(event);
	}

	const target = new URL(event.url.pathname + event.url.search, API_TARGET);
	const headers = new Headers();
	event.request.headers.forEach((value: string, key: string) => {
		if (!HOP_BY_HOP.has(key.toLowerCase())) {
			headers.set(key, value);
		}
	});

	const init: RequestInit = { method: event.request.method, headers, redirect: 'manual' };
	if (event.request.method !== 'GET' && event.request.method !== 'HEAD') {
		init.body = await event.request.arrayBuffer();
	}

	let upstream: Response;
	try {
		upstream = await fetch(target, init);
	} catch {
		return new Response(
			JSON.stringify({ statusCode: 502, message: 'API 服务不可用，请稍后再试' }),
			{
				status: 502,
				headers: { 'content-type': 'application/json; charset=utf-8' }
			}
		);
	}

	const responseHeaders = new Headers();
	upstream.headers.forEach((value, key) => {
		const lower = key.toLowerCase();
		if (lower === 'set-cookie' || HOP_BY_HOP.has(lower)) {
			return;
		}
		responseHeaders.set(key, value);
	});
	for (const cookie of upstream.headers.getSetCookie?.() ?? []) {
		responseHeaders.append('set-cookie', cookie);
	}

	return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
};

/** Expected SvelteKit/API errors keep their user-facing message; unexpected errors are logged and hidden. */
export const handleError: HandleServerError = ({ kind, error, event }) => {
	if (kind !== 'unknown') {
		return { message: error.message };
	}
	console.error('[web:server]', event.url.pathname, error);
	return { message: '服务器开小差了，请稍后再试' };
};
