import type { PlanLimitKey, QuotaOverrideInput, TenantQuotaOverride } from '#lib/api/types.js';

export interface LimitField {
	key: PlanLimitKey;
	label: string;
	kind: 'bytes' | 'count' | 'nullableCount';
}

export const LIMIT_FIELDS: readonly LimitField[] = [
	{ key: 'storageBytes', label: '存储空间', kind: 'bytes' },
	{ key: 'aiMonthlyTokens', label: '每月 AI Token', kind: 'count' },
	{ key: 'aiMonthlyCalls', label: '每月 AI 调用', kind: 'count' },
	{ key: 'storesMax', label: '店铺数上限', kind: 'nullableCount' },
	{ key: 'membersMax', label: '成员数上限', kind: 'nullableCount' }
];

export interface OverrideDraft {
	value: string;
	note: string;
	/** Value for a `datetime-local` input; empty means no expiry. */
	expiresAt: string;
}

export type OverrideDrafts = Record<PlanLimitKey, OverrideDraft>;

const BYTE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'] as const;

export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
		value /= 1024;
		unit += 1;
	}
	return unit === 0 ? `${value} B` : `${Number(value.toFixed(1))} ${BYTE_UNITS[unit]}`;
}

export function formatCount(value: number): string {
	return value.toLocaleString('en-US');
}

export function formatLimit(field: LimitField, value: number | null): string {
	if (value === null) return '不限';
	return field.kind === 'bytes' ? formatBytes(value) : formatCount(value);
}

export function emptyOverrideDrafts(): OverrideDrafts {
	return {
		storageBytes: { value: '', note: '', expiresAt: '' },
		aiMonthlyTokens: { value: '', note: '', expiresAt: '' },
		aiMonthlyCalls: { value: '', note: '', expiresAt: '' },
		storesMax: { value: '', note: '', expiresAt: '' },
		membersMax: { value: '', note: '', expiresAt: '' }
	};
}

function pad2(value: number): string {
	return String(value).padStart(2, '0');
}

/** Converts an ISO timestamp into the local `datetime-local` input format. */
export function toDateTimeLocalValue(iso: string | null): string {
	if (!iso) return '';
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return '';
	return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function draftsFromOverrides(overrides: readonly TenantQuotaOverride[]): OverrideDrafts {
	const drafts = emptyOverrideDrafts();
	for (const override of overrides) {
		drafts[override.key] = {
			value: String(override.value),
			note: override.note ?? '',
			expiresAt: toDateTimeLocalValue(override.expiresAt)
		};
	}
	return drafts;
}

export type OverrideBuildResult =
	{ ok: true; overrides: QuotaOverrideInput[] } | { ok: false; message: string };

/**
 * Turns the five per-limit inputs into the PUT body. Blank value = no override for that key;
 * expiry is edited as local `datetime-local` text and sent as an ISO timestamp (blank = no expiry).
 */
export function buildOverrideInputs(drafts: OverrideDrafts): OverrideBuildResult {
	const overrides: QuotaOverrideInput[] = [];
	for (const field of LIMIT_FIELDS) {
		const raw = drafts[field.key].value.trim();
		if (raw === '') continue;
		if (!/^\d+$/.test(raw)) {
			return { ok: false, message: `${field.label} 必须是非负整数` };
		}
		const value = Number(raw);
		if (!Number.isSafeInteger(value)) {
			return { ok: false, message: `${field.label} 超出可表示范围` };
		}
		const expiresRaw = drafts[field.key].expiresAt.trim();
		let expiresAt: string | null = null;
		if (expiresRaw) {
			const parsed = new Date(expiresRaw);
			if (Number.isNaN(parsed.getTime())) {
				return { ok: false, message: `${field.label}的过期时间格式不正确` };
			}
			expiresAt = parsed.toISOString();
		}
		const note = drafts[field.key].note.trim();
		overrides.push({
			key: field.key,
			value,
			...(note ? { note } : {}),
			...(expiresAt ? { expiresAt } : {})
		});
	}
	return { ok: true, overrides };
}
