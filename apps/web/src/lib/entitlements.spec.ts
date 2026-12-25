import { describe, expect, it } from 'vitest';
import {
	buildOverrideInputs,
	draftsFromOverrides,
	emptyOverrideDrafts,
	formatBytes,
	formatLimit,
	LIMIT_FIELDS,
	toDateTimeLocalValue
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

	it('hydrates drafts from existing overrides, including local expiry text', () => {
		const drafts = draftsFromOverrides(existing);
		expect(drafts.storageBytes).toEqual({
			value: '1000',
			note: 'beta',
			expiresAt: toDateTimeLocalValue(existing[0].expiresAt)
		});
		expect(drafts.storesMax).toEqual({ value: '', note: '', expiresAt: '' });
	});

	it('builds overrides only for non-empty inputs and keeps expiry', () => {
		const drafts = draftsFromOverrides(existing);
		drafts.storageBytes = { ...drafts.storageBytes, value: ' 2048 ', note: ' raise ' };
		drafts.storesMax = { value: '9', note: '', expiresAt: '' };
		const result = buildOverrideInputs(drafts);
		expect(result).toEqual({
			ok: true,
			overrides: [
				{
					key: 'storageBytes',
					value: 2048,
					note: 'raise',
					expiresAt: existing[0].expiresAt
				},
				{ key: 'storesMax', value: 9 }
			]
		});
	});

	it('sends a newly edited local expiry as an ISO timestamp', () => {
		const drafts = emptyOverrideDrafts();
		drafts.aiMonthlyCalls = { value: '50', note: '', expiresAt: '2027-06-30T12:00' };
		const result = buildOverrideInputs(drafts);
		expect(result).toEqual({
			ok: true,
			overrides: [
				{
					key: 'aiMonthlyCalls',
					value: 50,
					expiresAt: new Date('2027-06-30T12:00').toISOString()
				}
			]
		});
	});

	it('allows clearing an existing expiry', () => {
		const drafts = draftsFromOverrides(existing);
		drafts.storageBytes = { ...drafts.storageBytes, expiresAt: '' };
		expect(buildOverrideInputs(drafts)).toEqual({
			ok: true,
			overrides: [{ key: 'storageBytes', value: 1000, note: 'beta' }]
		});
	});

	it('returns an empty list when every draft is blank (clears overrides)', () => {
		expect(buildOverrideInputs(emptyOverrideDrafts())).toEqual({
			ok: true,
			overrides: []
		});
	});

	it('rejects negative, non-integer values or invalid expiry text', () => {
		const drafts = emptyOverrideDrafts();
		drafts.aiMonthlyTokens = { value: '-1', note: '', expiresAt: '' };
		expect(buildOverrideInputs(drafts)).toEqual({
			ok: false,
			message: '每月 AI Token 必须是非负整数'
		});
		drafts.aiMonthlyTokens = { value: '1.5', note: '', expiresAt: '' };
		expect(buildOverrideInputs(drafts).ok).toBe(false);
		drafts.aiMonthlyTokens = { value: '100', note: '', expiresAt: 'not-a-date' };
		expect(buildOverrideInputs(drafts)).toEqual({
			ok: false,
			message: '每月 AI Token的过期时间格式不正确'
		});
	});
});
