import { Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import {
  PLAN_LIMIT_KEYS,
  type PlanLimitKey,
  type PlanLimits,
  type TenantEntitlements,
  type TenantQuotaOverride,
  type TenantUsage,
} from '@starter/contracts';
import type { PlanRow, TenantQuotaOverrideRow } from '@core/database/schema/index.js';
import { applyQuotaOverrides, aiPeriodEnd, aiPeriodOf, quotaExceeded } from './entitlement-quota.js';
import { EntitlementsRepository } from './entitlements.repository.js';

export type QuotaResource = 'storage' | 'aiTokens' | 'aiCalls' | 'stores' | 'members';

/**
 * What a caller is about to add. Over-limit is always judged as `used + delta > limit`:
 * - storage: `addBytes <= 0` (delete/shrink) is always allowed, so downgraded tenants can free space.
 * - aiTokens: pass the estimated (or 0 for "any headroom") tokens of the call.
 * - aiCalls: defaults to 1 call.
 * - members: active memberships are counted in the DB; `additional` defaults to 1.
 * - stores: P1 has no `stores` table yet (Part B), so the caller passes the current count.
 */
export type EntitlementNeed =
  | { kind: 'storage'; addBytes: number }
  | { kind: 'aiTokens'; tokens: number }
  | { kind: 'aiCalls'; calls?: number }
  | { kind: 'members'; additional?: number }
  | { kind: 'stores'; current: number; additional?: number };

export const toPlan = (row: PlanRow) => ({
  code: row.code,
  name: row.name,
  limits: row.limits,
  active: row.active,
});

const isLimitKey = (key: string): key is PlanLimitKey =>
  (PLAN_LIMIT_KEYS as readonly string[]).includes(key);

const toOverride = (row: TenantQuotaOverrideRow): TenantQuotaOverride => ({
  key: row.key as PlanLimitKey,
  value: row.value,
  note: row.note ?? null,
  expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
});

@Injectable()
export class EntitlementService implements OnModuleInit {
  private readonly logger = new Logger(EntitlementService.name);

  constructor(private readonly repository: EntitlementsRepository) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.repository.upsertDefaultPlans();
    } catch (error) {
      this.logger.warn(`Could not sync default plans on startup: ${String(error)}`);
    }
  }

  /** Effective limits = plan.limits overlaid with non-expired tenant overrides. Never mutates stored usage. */
  async getEntitlements(tenantId: string): Promise<TenantEntitlements> {
    const tenant = await this.repository.findTenant(tenantId);
    if (!tenant) throw new NotFoundException('Tenant not found');
    const plan = await this.repository.findPlan(tenant.plan);
    if (!plan) throw new NotFoundException(`Plan ${tenant.plan} not found`);
    const now = new Date();
    const overrides = (await this.repository.listOverrides(tenantId)).filter(
      (row) => isLimitKey(row.key) && (!row.expiresAt || row.expiresAt > now),
    );
    return {
      plan: plan.code,
      limits: applyQuotaOverrides(plan.limits, overrides),
      overrides: overrides.map(toOverride),
    };
  }

  async getLimits(tenantId: string): Promise<PlanLimits> {
    return (await this.getEntitlements(tenantId)).limits;
  }

  async getUsage(tenantId: string): Promise<TenantUsage> {
    const { plan, limits } = await this.getEntitlements(tenantId);
    const now = new Date();
    const month = aiPeriodOf(now);
    const [storageRow, aiRow] = await Promise.all([
      this.repository.findStorageUsage(tenantId),
      this.repository.findAiUsage(tenantId, month),
    ]);
    return {
      plan,
      periodEnd: aiPeriodEnd(now).toISOString(),
      storage: {
        usedBytes: storageRow?.storageBytes ?? 0,
        limitBytes: limits.storageBytes,
      },
      ai: {
        month,
        tokens: aiRow?.totalTokens ?? 0,
        calls: aiRow?.calls ?? 0,
        limitTokens: limits.aiMonthlyTokens,
        limitCalls: limits.aiMonthlyCalls,
      },
    };
  }

  /**
   * Throws 403 `{ code: 'QUOTA_EXCEEDED', resource }` when the addition would exceed the
   * tenant's effective limits. Existing data is never deleted or hidden by a downgrade.
   */
  async assertAllowed(tenantId: string, need: EntitlementNeed): Promise<void> {
    const limits = await this.getLimits(tenantId);
    const now = new Date();
    switch (need.kind) {
      case 'storage': {
        if (need.addBytes <= 0) return;
        const used = (await this.repository.findStorageUsage(tenantId))?.storageBytes ?? 0;
        if (used + need.addBytes > limits.storageBytes) throw quotaExceeded('storage');
        return;
      }
      case 'aiTokens': {
        const ai = await this.repository.findAiUsage(tenantId, aiPeriodOf(now));
        if ((ai?.totalTokens ?? 0) + need.tokens > limits.aiMonthlyTokens) throw quotaExceeded('aiTokens');
        return;
      }
      case 'aiCalls': {
        const ai = await this.repository.findAiUsage(tenantId, aiPeriodOf(now));
        if ((ai?.calls ?? 0) + (need.calls ?? 1) > limits.aiMonthlyCalls) throw quotaExceeded('aiCalls');
        return;
      }
      case 'members': {
        if (limits.membersMax === null) return;
        const used = await this.repository.countActiveMembers(tenantId);
        if (used + (need.additional ?? 1) > limits.membersMax) throw quotaExceeded('members');
        return;
      }
      case 'stores': {
        if (limits.storesMax === null) return;
        if (need.current + (need.additional ?? 1) > limits.storesMax) throw quotaExceeded('stores');
        return;
      }
    }
  }
}