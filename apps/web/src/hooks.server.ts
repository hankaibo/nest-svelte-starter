import type { Handle, HandleServerError } from '@sveltejs/kit/hooks';
import { API_PROXY_TARGET } from '$app/env/private';

/**
 * Same-origin API gateway for the built Node server (and `vite preview`).
 * In `vite dev` the Vite proxy takes care of `/api`, so this only runs in
 * production-like runs. Keeping the browser on one origin means cookies and
 * CSRF checks behave exactly as they do behind a reverse proxy.
 */
const API_TARGET = API_PROXY_TARGET;
const UPSTREAM_TIMEOUT_MS = 30_000;
const MAX_PROXY_BODY_BYTES = 10 * 1024 * 1024;
const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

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

const jsonError = (status: number, message: string, extraHeaders?: Record<string, string>) =>
	new Response(JSON.stringify({ statusCode: status, message }), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', ...extraHeaders }
	});

export const handle: Handle = async ({ event, resolve }) => {
	if (!event.url.pathname.startsWith('/api/')) {
		return resolve(event);
	}

	const method = event.request.method.toUpperCase();
	if (!ALLOWED_METHODS.has(method)) {
		return jsonError(405, 'Method not allowed', { allow: [...ALLOWED_METHODS].join(', ') });
	}

	const declaredLength = Number(event.request.headers.get('content-length') ?? '0');
	if (Number.isFinite(declaredLength) && declaredLength > MAX_PROXY_BODY_BYTES) {
		return jsonError(413, 'Request body too large');
	}

	const target = new URL(event.url.pathname + event.url.search, API_TARGET);
	const headers = new Headers();
	event.request.headers.forEach((value: string, key: string) => {
		if (!HOP_BY_HOP.has(key.toLowerCase())) {
			headers.set(key, value);
		}
	});

	const init: RequestInit = { method, headers, redirect: 'manual' };
	if (method !== 'GET' && method !== 'HEAD') {
		const body = await event.request.arrayBuffer();
		if (body.byteLength > MAX_PROXY_BODY_BYTES) {
			return jsonError(413, 'Request body too large');
		}
		init.body = body;
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
	let upstream: Response;
	try {
		upstream = await fetch(target, { ...init, signal: controller.signal });
	} catch (error) {
		if (error instanceof Error && error.name === 'AbortError') {
			return jsonError(504, 'API 服务响应超时，请稍后再试');
		}
		return jsonError(502, 'API 服务不可用，请稍后再试');
	} finally {
		clearTimeout(timer);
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
