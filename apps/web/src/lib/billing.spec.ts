import { describe, expect, it } from 'vitest';
import {
	appleEnvironmentLabel,
	subscriptionStatusLabel,
	subscriptionStatusVariant
} from './billing';

describe('billing display helpers', () => {
	it('labels every Apple subscription status', () => {
		expect(subscriptionStatusLabel('active')).toBe('生效中');
		expect(subscriptionStatusLabel('grace_period')).toBe('宽限期');
		expect(subscriptionStatusLabel('billing_retry')).toBe('扣款重试中');
		expect(subscriptionStatusLabel('expired')).toBe('已过期');
		expect(subscriptionStatusLabel('revoked')).toBe('已撤销');
	});

	it('maps healthy statuses to non-destructive variants', () => {
		expect(subscriptionStatusVariant('active')).toBe('default');
		expect(subscriptionStatusVariant('grace_period')).toBe('secondary');
		expect(subscriptionStatusVariant('billing_retry')).toBe('secondary');
		expect(subscriptionStatusVariant('expired')).toBe('destructive');
		expect(subscriptionStatusVariant('revoked')).toBe('destructive');
	});

	it('labels Apple environments', () => {
		expect(appleEnvironmentLabel('production')).toBe('生产');
		expect(appleEnvironmentLabel('sandbox')).toBe('沙盒');
	});
});
