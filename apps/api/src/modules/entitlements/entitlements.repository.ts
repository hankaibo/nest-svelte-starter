import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { DEFAULT_PLANS, type PlanSource } from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import {
  aiUsageCounters,
  memberships,
  plans,
  tenantQuotaOverrides,
  tenantUsage,
  tenants,
  type AiUsageCounterRow,
  type PlanRow,
  type TenantQuotaOverrideRow,
  type TenantRow,
  type TenantUsageRow,
} from '@core/database/schema/index.js';

export interface NewQuotaOverride {
  tenantId: string;
  key: string;
  value: number;
  note: string | null;
  expiresAt: Date | null;
}

@Injectable()
export class EntitlementsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /** Built-in plans are code-defined; startup/seed sync keeps their limits in step with PLAN_LIMITS. */
  async upsertDefaultPlans(): Promise<void> {
    await this.db
      .insert(plans)
      .values(DEFAULT_PLANS.map((plan) => ({ code: plan.code, name: plan.name, limits: plan.limits })))
      .onConflictDoUpdate({
        target: plans.code,
        set: {
          name: sql`excluded.name`,
          limits: sql`excluded.limits`,
          active: true,
          updatedAt: new Date(),
        },
      });
  }

  /** Built-in plans keep their PLAN_LIMITS declaration order; any extra rows follow alphabetically. */
  async listPlans(): Promise<PlanRow[]> {
    const rows = await this.db.select().from(plans).orderBy(asc(plans.createdAt), asc(plans.code));
    const builtInOrder = new Map(DEFAULT_PLANS.map((plan, index) => [plan.code, index]));
    return rows.sort((a, b) => {
      const ai = builtInOrder.get(a.code) ?? Number.MAX_SAFE_INTEGER;
      const bi = builtInOrder.get(b.code) ?? Number.MAX_SAFE_INTEGER;
      return ai === bi ? a.code.localeCompare(b.code) : ai - bi;
    });
  }

  async findPlan(code: string, conn: DbExecutor = this.db): Promise<PlanRow | null> {
    const [row] = await conn.select().from(plans).where(eq(plans.code, code)).limit(1);
    return row ?? null;
  }

  async findTenant(tenantId: string, conn: DbExecutor = this.db): Promise<TenantRow | null> {
    const [row] = await conn.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    return row ?? null;
  }

  async lockTenant(conn: DbExecutor, tenantId: string): Promise<TenantRow | null> {
    const [row] = await conn.select().from(tenants).where(eq(tenants.id, tenantId)).for('update');
    return row ?? null;
  }

  async setTenantPlan(
    conn: DbExecutor,
    tenantId: string,
    plan: string,
    planSource: PlanSource = 'manual',
  ): Promise<TenantRow | null> {
    const [row] = await conn
      .update(tenants)
      .set({ plan, planSource, updatedAt: new Date() })
      .where(eq(tenants.id, tenantId))
      .returning();
    return row ?? null;
  }

  async listOverrides(tenantId: string, conn: DbExecutor = this.db): Promise<TenantQuotaOverrideRow[]> {
    return conn
      .select()
      .from(tenantQuotaOverrides)
      .where(eq(tenantQuotaOverrides.tenantId, tenantId))
      .orderBy(asc(tenantQuotaOverrides.key));
  }

  async deleteOverrides(conn: DbExecutor, tenantId: string): Promise<void> {
    await conn.delete(tenantQuotaOverrides).where(eq(tenantQuotaOverrides.tenantId, tenantId));
  }

  async insertOverrides(conn: DbExecutor, rows: NewQuotaOverride[]): Promise<void> {
    if (rows.length > 0) {
      await conn.insert(tenantQuotaOverrides).values(rows);
    }
  }

  async findStorageUsage(tenantId: string, conn: DbExecutor = this.db): Promise<TenantUsageRow | null> {
    const [row] = await conn.select().from(tenantUsage).where(eq(tenantUsage.tenantId, tenantId)).limit(1);
    return row ?? null;
  }

  async findAiUsage(
    tenantId: string,
    period: string,
    conn: DbExecutor = this.db,
  ): Promise<AiUsageCounterRow | null> {
    const [row] = await conn
      .select()
      .from(aiUsageCounters)
      .where(
        and(
          eq(aiUsageCounters.tenantId, tenantId),
          eq(aiUsageCounters.period, period),
          eq(aiUsageCounters.feature, '*'),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** `users.id` for the audit actor of member mutations. */
  async countActiveMembers(tenantId: string, conn: DbExecutor = this.db): Promise<number> {
    const [row] = await conn
      .select({ count: sql<number>`count(*)::int` })
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.status, 'active')));
    return row?.count ?? 0;
  }
}
