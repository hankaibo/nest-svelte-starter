export const DEFAULT_API_BASE = '/api/v1';

/** Resolves `PUBLIC_API_BASE`: an absolute API origin in production, the same-origin path otherwise. */
export function resolveApiBase(value: string | undefined): string {
	const trimmed = value?.trim().replace(/\/+$/, '');
	return trimmed ? trimmed : DEFAULT_API_BASE;
}
