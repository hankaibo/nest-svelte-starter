const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validates a full UUID filter before sending it to endpoints that enforce uuidSchema. */
export function isUuid(value: string): boolean {
	return UUID_PATTERN.test(value.trim());
}

/** Shortens UUIDs / long identifiers for dense admin tables. */
export function shortId(value: string | null | undefined): string {
	if (!value) return '—';
	return value.length > 10 ? `${value.slice(0, 8)}…` : value;
}

/** Compact one-line JSON preview for audit event data cells. */
export function previewJson(value: unknown, maxLength = 100): string {
	if (value === null || value === undefined) return '—';
	let serialized: string;
	try {
		serialized = JSON.stringify(value) ?? '';
	} catch {
		serialized = '';
	}
	if (!serialized || serialized === '{}') return '—';
	return serialized.length > maxLength ? `${serialized.slice(0, maxLength - 1)}…` : serialized;
}

export function formatDurationMs(ms: number): string {
	if (!Number.isFinite(ms) || ms < 0) return '0 ms';
	if (ms < 1000) return `${Math.round(ms)} ms`;
	return `${Number((ms / 1000).toFixed(2))} s`;
}

export function describeActor(actorType: string, actorId: string | null): string {
	if (actorType === 'system') return '系统自动';
	const short = shortId(actorId);
	return actorType === 'platform_admin' ? `管理员 ${short}` : `用户 ${short}`;
}
