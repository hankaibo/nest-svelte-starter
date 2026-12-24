import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PLAN_LIMITS, type PlanLimits } from '@starter/contracts';
import { describe, expect, it, vi } from 'vitest';
import { EntitlementService } from './entitlement.service.js';

const freeLimits: PlanLimits = { ...PLAN_LIMITS.free };

const makeRepo = (overrides: Partial<Record<string, unknown>> = {}) => ({
  upsertDefaultPlans: vi.fn().mockResolvedValue(undefined),
  findTenant: vi.fn().mockResolvedValue({ id: 't1', plan: 'free' }),
  findPlan: vi.fn().mockResolvedValue({ code: 'free', name: '免费版', limits: freeLimits, active: true }),
  listOverrides: vi.fn().mockResolvedValue([]),
  findStorageUsage: vi.fn().mockResolvedValue(null),
  findAiUsage: vi.fn().mockResolvedValue(null),
  countActiveMembers: vi.fn().mockResolvedValue(0),
  ...overrides,
});

const makeService = (overrides: Partial<Record<string, unknown>> = {}) => {
  const repo = makeRepo(overrides);
  return { repo, service: new EntitlementService(repo as never) };
};

const expectQuota = async (promise: Promise<unknown>, resource: string) => {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ForbiddenException);
  expect((error as ForbiddenException).getResponse()).toMatchObject({
    statusCode: 403,
    code: 'QUOTA_EXCEEDED',
    resource,
  });
};

describe('EntitlementService', () => {
  it('overlays active overrides on the plan limits and ignores expired or unknown keys', async () => {
    const future = new Date(Date.now() + 86_400_000);
    const past = new Date(Date.now() - 86_400_000);
    const { service } = makeService({
      listOverrides: vi.fn().mockResolvedValue([
        { key: 'storageBytes', value: 1_000, note: 'beta', expiresAt: future },
        { key: 'storesMax', value: 99, note: null, expiresAt: null },
        { key: 'aiMonthlyTokens', value: 1, note: 'expired', expiresAt: past },
        { key: 'bogus', value: 5, note: null, expiresAt: null },
      ]),
    });

    const entitlements = await service.getEntitlements('t1');

    expect(entitlements.plan).toBe('free');
    expect(entitlements.limits.storageBytes).toBe(1_000);
    expect(entitlements.limits.storesMax).toBe(99);
    expect(entitlements.limits.aiMonthlyTokens).toBe(freeLimits.aiMonthlyTokens);
    expect(entitlements.overrides.map((item) => item.key)).toEqual(['storageBytes', 'storesMax']);
    expect(entitlements.overrides[0]).toMatchObject({ note: 'beta', expiresAt: future.toISOString() });
  });

  it('throws 404 when the tenant or its plan no longer exists', async () => {
    const missingTenant = makeService({ findTenant: vi.fn().mockResolvedValue(null) });
    await expect(missingTenant.service.getEntitlements('t1')).rejects.toBeInstanceOf(NotFoundException);

    const missingPlan = makeService({ findPlan: vi.fn().mockResolvedValue(null) });
    await expect(missingPlan.service.getEntitlements('t1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('enforces the storage limit including overrides, and always allows shrinking/deleting', async () => {
    const { service } = makeService({
      findStorageUsage: vi.fn().mockResolvedValue({ tenantId: 't1', storageBytes: 190 }),
      listOverrides: vi.fn().mockResolvedValue([
        { key: 'storageBytes', value: 200, note: null, expiresAt: null },
      ]),
    });

    await expect(service.assertAllowed('t1', { kind: 'storage', addBytes: 10 })).resolves.toBeUndefined();
    await expectQuota(service.assertAllowed('t1', { kind: 'storage', addBytes: 11 }), 'storage');

    // Already over the limit after a downgrade: deletes (delta <= 0) still pass, new uploads do not.
    const downgraded = makeService({
      findStorageUsage: vi.fn().mockResolvedValue({ tenantId: 't1', storageBytes: 500 }),
      listOverrides: vi.fn().mockResolvedValue([
        { key: 'storageBytes', value: 100, note: null, expiresAt: null },
      ]),
    });
    await expect(downgraded.service.assertAllowed('t1', { kind: 'storage', addBytes: -50 })).resolves.toBeUndefined();
    await expect(downgraded.service.assertAllowed('t1', { kind: 'storage', addBytes: 0 })).resolves.toBeUndefined();
    await expectQuota(downgraded.service.assertAllowed('t1', { kind: 'storage', addBytes: 1 }), 'storage');
  });

  it('enforces monthly AI token and call limits from the current counters', async () => {
    const { service, repo } = makeService({
      findAiUsage: vi.fn().mockResolvedValue({ totalTokens: 49_990, calls: 200 }),
    });

    await service.assertAllowed('t1', { kind: 'aiTokens', tokens: 10 });
    await expectQuota(service.assertAllowed('t1', { kind: 'aiTokens', tokens: 11 }), 'aiTokens');

    await expectQuota(service.assertAllowed('t1', { kind: 'aiCalls' }), 'aiCalls');
    await expect(service.assertAllowed('t1', { kind: 'aiCalls', calls: 0 })).resolves.toBeUndefined();
    expect(repo.findAiUsage).toHaveBeenCalledWith('t1', expect.stringMatching(/^\d{4}-\d{2}$/));
  });

  it('counts active members against membersMax', async () => {
    const { service } = makeService({
      countActiveMembers: vi.fn().mockResolvedValue(freeLimits.membersMax! - 1),
    });
    await expect(service.assertAllowed('t1', { kind: 'members' })).resolves.toBeUndefined();
    await expectQuota(service.assertAllowed('t1', { kind: 'members', additional: 2 }), 'members');

    const unlimited = makeService({
      findPlan: vi.fn().mockResolvedValue({ code: 'max', name: '旗舰版', limits: PLAN_LIMITS.max, active: true }),
      findTenant: vi.fn().mockResolvedValue({ id: 't1', plan: 'max' }),
      countActiveMembers: vi.fn().mockResolvedValue(10_000),
    });
    await expect(unlimited.service.assertAllowed('t1', { kind: 'members' })).resolves.toBeUndefined();
  });

  it('checks storesMax against the caller-provided count and treats null as unlimited', async () => {
    const { service } = makeService();
    await expectQuota(service.assertAllowed('t1', { kind: 'stores', current: 1 }), 'stores');
    await expect(service.assertAllowed('t1', { kind: 'stores', current: 0 })).resolves.toBeUndefined();

    const max = makeService({
      findPlan: vi.fn().mockResolvedValue({ code: 'max', name: '旗舰版', limits: PLAN_LIMITS.max, active: true }),
      findTenant: vi.fn().mockResolvedValue({ id: 't1', plan: 'max' }),
    });
    await expect(max.service.assertAllowed('t1', { kind: 'stores', current: 999 })).resolves.toBeUndefined();
  });

  it('reports usage for the current UTC month with effective limits', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T08:00:00.000Z'));
    try {
      const { service } = makeService({
        findStorageUsage: vi.fn().mockResolvedValue({ tenantId: 't1', storageBytes: 1_234 }),
        findAiUsage: vi.fn().mockResolvedValue({
          tenantId: 't1',
          period: '2026-12',
          feature: '*',
          calls: 7,
          inputTokens: 100,
          outputTokens: 50,
          totalTokens: 150,
        }),
        listOverrides: vi.fn().mockResolvedValue([
          { key: 'storageBytes', value: 9_999, note: null, expiresAt: null },
        ]),
      });

      const usage = await service.getUsage('t1');

      expect(usage).toEqual({
        plan: 'free',
        periodEnd: '2027-01-01T00:00:00.000Z',
        storage: { usedBytes: 1_234, limitBytes: 9_999 },
        ai: {
          month: '2026-12',
          tokens: 150,
          calls: 7,
          limitTokens: freeLimits.aiMonthlyTokens,
          limitCalls: freeLimits.aiMonthlyCalls,
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports zero usage when no ledger rows exist yet', async () => {
    const { service } = makeService();
    const usage = await service.getUsage('t1');
    expect(usage.storage).toEqual({ usedBytes: 0, limitBytes: freeLimits.storageBytes });
    expect(usage.ai.tokens).toBe(0);
    expect(usage.ai.calls).toBe(0);
  });
});