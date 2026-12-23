export const DEFAULT_API_BASE = '/api/v1';

/** Resolves `PUBLIC_API_BASE`: an absolute API origin in production, the same-origin path otherwise. */
export function resolveApiBase(value: string | undefined): string {
	const trimmed = value?.trim().replace(/\/+$/, '');
	if (!trimmed) {
		return DEFAULT_API_BASE;
	}
	if (trimmed.startsWith('/')) {
		return trimmed;
	}
	if (/^https?:\/\//.test(trimmed)) {
		return trimmed;
	}
	throw new Error(`PUBLIC_API_BASE must be "/api/v1" or an absolute http(s) URL: ${trimmed}`);
}
