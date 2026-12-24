import { describe, expect, it } from 'vitest';
import {
	buildOverrideInputs,
	draftsFromOverrides,
	emptyOverrideDrafts,
	formatBytes,
	formatLimit,
	LIMIT_FIELDS
} from './entitlements';

describe('entitlement formatting', () => {
	it('formats byte limits with binary units', () => {
		expect(formatBytes(0)).toBe('0 B');
		expect(formatBytes(512)).toBe('512 B');
		expect(formatBytes(1024)).toBe('1 KiB');
		expect(formatBytes(200 * 1024 * 1024)).toBe('200 MiB');
		expect(formatBytes(20 * 1024 * 1024 * 1024)).toBe('20 GiB');
		expect(formatBytes(200 * 1024 * 1024 * 1024)).toBe('200 GiB');
	});

	it('renders null limits as unlimited', () => {
		const storage = LIMIT_FIELDS.find((field) => field.key === 'storageBytes')!;
		const stores = LIMIT_FIELDS.find((field) => field.key === 'storesMax')!;
		expect(formatLimit(storage, 1048576)).toBe('1 MiB');
		expect(formatLimit(stores, null)).toBe('不限');
		expect(formatLimit(stores, 5)).toBe('5');
	});
});

describe('override drafts', () => {
	const existing = [
		{
			key: 'storageBytes' as const,
			value: 1000,
			note: 'beta',
			expiresAt: '2027-01-01T00:00:00.000Z'
		}
	];

	it('hydrates drafts from existing overrides', () => {
		const drafts = draftsFromOverrides(existing);
		expect(drafts.storageBytes).toEqual({ value: '1000', note: 'beta' });
		expect(drafts.storesMax).toEqual({ value: '', note: '' });
	});

	it('builds overrides only for non-empty inputs and preserves expiry', () => {
		const drafts = emptyOverrideDrafts();
		drafts.storageBytes = { value: ' 2048 ', note: ' raise ' };
		drafts.storesMax = { value: '9', note: '' };
		const result = buildOverrideInputs(drafts, existing);
		expect(result).toEqual({
			ok: true,
			overrides: [
				{
					key: 'storageBytes',
					value: 2048,
					note: 'raise',
					expiresAt: '2027-01-01T00:00:00.000Z'
				},
				{ key: 'storesMax', value: 9 }
			]
		});
	});

	it('returns an empty list when every draft is blank (clears overrides)', () => {
		expect(buildOverrideInputs(emptyOverrideDrafts(), existing)).toEqual({
			ok: true,
			overrides: []
		});
	});

	it('rejects negative or non-integer values', () => {
		const drafts = emptyOverrideDrafts();
		drafts.aiMonthlyTokens = { value: '-1', note: '' };
		expect(buildOverrideInputs(drafts, [])).toEqual({
			ok: false,
			message: '每月 AI Token 必须是非负整数'
		});
		drafts.aiMonthlyTokens = { value: '1.5', note: '' };
		expect(buildOverrideInputs(drafts, []).ok).toBe(false);
	});
});
