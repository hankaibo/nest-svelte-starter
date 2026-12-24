import { PUBLIC_API_BASE } from '$app/env/public';

export const API_BASE = PUBLIC_API_BASE;

export class ApiError extends Error {
	readonly status: number;
	readonly errors?: Record<string, string>;

	constructor(message: string, status: number, errors?: Record<string, string>) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
		this.errors = errors;
	}
}

/** Flattens the API's error envelope into one human-readable sentence. */
export function errorMessage(error: unknown): string {
	if (error instanceof ApiError) {
		if (error.errors && Object.keys(error.errors).length > 0) {
			return Object.values(error.errors).join('；');
		}
		if (error.status === 0) {
			return '无法连接到 API 服务，请确认后端已启动';
		}
		return error.message;
	}
	if (error instanceof Error) {
		return error.message;
	}
	return '发生未知错误';
}

interface RequestOptions {
	method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
	body?: unknown;
	signal?: AbortSignal;
}

/** Shared parsing of the backend's HTTP status + error envelope for browser and server API calls. */
export async function parseApiResponse<T>(response: Response): Promise<T> {
	if (response.status === 204) {
		return undefined as T;
	}

	const payload: unknown = await response.json().catch(() => null);

	if (!response.ok) {
		const record = (payload ?? {}) as {
			message?: string | string[];
			errors?: Record<string, string>;
		};
		const message = Array.isArray(record.message)
			? record.message.join('，')
			: (record.message ?? `请求失败（${response.status}）`);
		throw new ApiError(message, response.status, record.errors);
	}

	return payload as T;
}

/**
 * Thin fetch wrapper for the NestJS API.
 * Cookies travel with `credentials: 'include'`: same-origin `/api/v1` in dev, `PUBLIC_API_BASE` in production.
 */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
	const { method = 'GET', body, signal } = options;

	let response: Response;
	try {
		response = await fetch(`${API_BASE}${path}`, {
			method,
			credentials: 'include',
			headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body),
			signal
		});
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') {
			throw error;
		}
		throw new ApiError('无法连接到 API 服务，请确认后端已启动', 0);
	}

	return parseApiResponse<T>(response);
}

/**
 * Uploads multipart FormData; the browser must set the Content-Type boundary itself.
 */
export async function apiUpload<T>(
	path: string,
	body: FormData,
	options: { signal?: AbortSignal } = {}
): Promise<T> {
	let response: Response;
	try {
		response = await fetch(`${API_BASE}${path}`, {
			method: 'POST',
			credentials: 'include',
			body,
			signal: options.signal
		});
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') {
			throw error;
		}
		throw new ApiError('无法连接到 API 服务，请确认后端已启动', 0);
	}

	return parseApiResponse<T>(response);
}
