import { describe, expect, it } from 'vitest';
import {
	buildAiFeatureInput,
	formatAiTimeout,
	formatMaxOutputTokens,
	maskApiKey,
	parseOptionalPositiveInt
} from './ai';

describe('AI admin helpers', () => {
	it('masks provider keys down to the last four characters', () => {
		expect(maskApiKey('1234')).toBe('••••1234');
		expect(maskApiKey(null)).toBe('未设置');
	});

	it('formats timeout and max output tokens for readable summaries', () => {
		expect(formatAiTimeout(30000)).toBe('30 s');
		expect(formatAiTimeout(1500)).toBe('1500 ms');
		expect(formatMaxOutputTokens(null)).toBe('模型默认');
		expect(formatMaxOutputTokens(2048)).toBe('2048');
	});

	it('parses optional positive integers and rejects invalid values', () => {
		expect(parseOptionalPositiveInt('', 128000)).toBeNull();
		expect(parseOptionalPositiveInt(' 2048 ', 128000)).toBe(2048);
		expect(parseOptionalPositiveInt('0', 128000)).toBeUndefined();
		expect(parseOptionalPositiveInt('12.5', 128000)).toBeUndefined();
		expect(parseOptionalPositiveInt('abc', 128000)).toBeUndefined();
		expect(parseOptionalPositiveInt('128001', 128000)).toBeUndefined();
	});

	it('builds a feature upsert input and reports missing fields', () => {
		const ok = buildAiFeatureInput({
			code: 'receipt_parse',
			providerId: 'provider-1',
			model: 'gpt-4o-mini',
			maxOutputTokens: '',
			timeoutMs: '30000',
			enabled: true
		});
		expect(ok).toEqual({
			ok: true,
			input: {
				providerId: 'provider-1',
				model: 'gpt-4o-mini',
				maxOutputTokens: null,
				timeoutMs: 30000,
				enabled: true
			}
		});
		expect(
			buildAiFeatureInput({
				code: ' ',
				providerId: 'provider-1',
				model: 'm',
				maxOutputTokens: '',
				timeoutMs: '30000',
				enabled: true
			}).ok
		).toBe(false);
		expect(
			buildAiFeatureInput({
				code: 'receipt_parse',
				providerId: '',
				model: 'm',
				maxOutputTokens: '',
				timeoutMs: '30000',
				enabled: true
			}).ok
		).toBe(false);
		expect(
			buildAiFeatureInput({
				code: 'receipt_parse',
				providerId: 'p',
				model: 'm',
				maxOutputTokens: '0',
				timeoutMs: '30000',
				enabled: true
			}).ok
		).toBe(false);
		expect(
			buildAiFeatureInput({
				code: 'receipt_parse',
				providerId: 'p',
				model: 'm',
				maxOutputTokens: '',
				timeoutMs: '',
				enabled: true
			}).ok
		).toBe(false);
	});
});
