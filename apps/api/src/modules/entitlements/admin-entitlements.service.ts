import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import type {
  Plan,
  ReplaceQuotaOverridesInput,
  Tenant,
  TenantEntitlements,
  TenantUsage,
  UpdateTenantPlanInput,
} from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { audit } from '@modules/audit/audit.js';
import { toTenant } from '@modules/tenants/tenants.service.js';
import { EntitlementService, toPlan } from './entitlement.service.js';
import { EntitlementsRepository } from './entitlements.repository.js';

@Injectable()
export class AdminEntitlementsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly repository: EntitlementsRepository,
    private readonly entitlementService: EntitlementService,
  ) {}

  async listPlans(): Promise<Plan[]> {
    const rows = await this.repository.listPlans();
    return rows.map(toPlan);
  }

  async getEntitlements(tenantId: string): Promise<TenantEntitlements> {
    return this.entitlementService.getEntitlements(tenantId);
  }

  async getUsage(tenantId: string): Promise<TenantUsage> {
    return this.entitlementService.getUsage(tenantId);
  }

  /** Changes the tenant plan in place; stored data/usage is untouched (downgrade keeps old data readable/removable). */
  async setPlan(adminId: string, tenantId: string, input: UpdateTenantPlanInput): Promise<Tenant> {
    return this.db.transaction(async (tx) => {
      const tenant = await this.repository.lockTenant(tx, tenantId);
      if (!tenant) throw new NotFoundException('Tenant not found');
      const plan = await this.repository.findPlan(input.plan, tx);
      if (!plan || !plan.active) {
        throw new UnprocessableEntityException({
          statusCode: 422,
          message: 'Validation failed',
          errors: { plan: 'Unknown or inactive plan' },
        });
      }
      if (tenant.plan === plan.code) return toTenant(tenant);
      const updated = await this.repository.setTenantPlan(tx, tenantId, plan.code, 'manual');
      await audit(tx, {
        tenantId,
        actorId: adminId,
        actorType: 'platform_admin',
        action: 'tenant.plan_changed',
        data: { from: tenant.plan, to: plan.code, source: 'manual' },
      });
      return toTenant(updated!);
    });
  }

  /** PUT semantics: replaces all overrides of the tenant atomically and records the before/after audit row. */
  async replaceOverrides(
    adminId: string,
    tenantId: string,
    input: ReplaceQuotaOverridesInput,
  ): Promise<TenantEntitlements> {
    await this.db.transaction(async (tx) => {
      const tenant = await this.repository.lockTenant(tx, tenantId);
      if (!tenant) throw new NotFoundException('Tenant not found');
      const before = await this.repository.listOverrides(tenantId, tx);
      const rows = input.overrides.map((item) => ({
        tenantId,
        key: item.key,
        value: item.value,
        note: item.note?.length ? item.note : null,
        expiresAt: item.expiresAt ? new Date(item.expiresAt) : null,
      }));
      await this.repository.deleteOverrides(tx, tenantId);
      await this.repository.insertOverrides(tx, rows);
      await audit(tx, {
        tenantId,
        actorId: adminId,
        actorType: 'platform_admin',
        action: 'tenant.quota_overrides_replaced',
        data: {
          before: before.map((row) => ({
            key: row.key,
            value: row.value,
            note: row.note ?? null,
            expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
          })),
          after: rows.map((row) => ({
            key: row.key,
            value: row.value,
            note: row.note,
            expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
          })),
        },
      });
    });
    return this.entitlementService.getEntitlements(tenantId);
  }
}
