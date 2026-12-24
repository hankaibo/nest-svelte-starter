import { PLAN_LIMITS } from '@starter/contracts';
import { describe, expect, it } from 'vitest';
import { applyQuotaOverrides, aiPeriodEnd, aiPeriodOf } from './entitlement-quota.js';

describe('entitlement quota helpers', () => {
  it('derives UTC monthly periods and exclusive period ends', () => {
    expect(aiPeriodOf(new Date('2026-12-24T23:59:59.000Z'))).toBe('2026-12');
    expect(aiPeriodOf(new Date('2026-12-31T23:59:59.000Z'))).toBe('2026-12');
    expect(aiPeriodEnd(new Date('2026-12-24T08:00:00.000Z')).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(aiPeriodEnd(new Date('2026-01-31T00:00:00.000Z')).toISOString()).toBe('2026-02-01T00:00:00.000Z');
  });

  it('applies known override keys on a copy and ignores unknown ones', () => {
    const base = PLAN_LIMITS.free;
    const limits = applyQuotaOverrides(base, [
      { key: 'storageBytes', value: 42 },
      { key: 'storesMax', value: 8 },
      { key: 'unknown', value: 1 },
    ]);
    expect(limits.storageBytes).toBe(42);
    expect(limits.storesMax).toBe(8);
    expect(limits.aiMonthlyTokens).toBe(base.aiMonthlyTokens);
    expect(base.storageBytes).toBe(PLAN_LIMITS.free.storageBytes);
  });
});