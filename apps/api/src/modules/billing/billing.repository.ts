import { Inject, Injectable } from '@nestjs/common';
import { asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import {
  appleSubscriptionNotifications,
  appleSubscriptions,
  plans,
  tenants,
  type AppleSubscriptionRow,
  type PlanRow,
  type TenantRow,
} from '@core/database/schema/index.js';

export type NewAppleSubscription = typeof appleSubscriptions.$inferInsert;
export type AppleSubscriptionPatch = Partial<Omit<NewAppleSubscription, 'id' | 'createdAt'>>;
export type NewAppleNotification = typeof appleSubscriptionNotifications.$inferInsert;

@Injectable()
export class BillingRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /**
   * Locks tenants in ascending id order so concurrent Apple callbacks + client syncs + admin
   * plan changes acquire row locks in a deterministic order (deadlock prevention).
   */
  async lockTenants(conn: DbExecutor, tenantIds: string[]): Promise<TenantRow[]> {
    const unique = [...new Set(tenantIds.filter(Boolean))].sort();
    if (unique.length === 0) return [];
    return conn
      .select()
      .from(tenants)
      .where(inArray(tenants.id, unique))
      .orderBy(asc(tenants.id))
      .for('update');
  }

  async findTenant(conn: DbExecutor, tenantId: string): Promise<TenantRow | null> {
    const [row] = await conn.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    return row ?? null;
  }

  async findPlan(code: string, conn: DbExecutor = this.db): Promise<PlanRow | null> {
    const [row] = await conn.select().from(plans).where(eq(plans.code, code)).limit(1);
    return row ?? null;
  }

  async findSubscriptionByOriginalTx(
    conn: DbExecutor,
    originalTransactionId: string,
    forUpdate = false,
  ): Promise<AppleSubscriptionRow | null> {
    const query = conn
      .select()
      .from(appleSubscriptions)
      .where(eq(appleSubscriptions.originalTransactionId, originalTransactionId))
      .limit(1);
    const [row] = forUpdate ? await query.for('update') : await query;
    return row ?? null;
  }

  async listSubscriptionsByTenant(conn: DbExecutor, tenantId: string): Promise<AppleSubscriptionRow[]> {
    return conn
      .select()
      .from(appleSubscriptions)
      .where(eq(appleSubscriptions.tenantId, tenantId))
      .orderBy(desc(appleSubscriptions.createdAt), desc(appleSubscriptions.signedDate));
  }

  async listSubscriptionsForReconcile(conn: DbExecutor, limit: number): Promise<AppleSubscriptionRow[]> {
    return conn
      .select()
      .from(appleSubscriptions)
      .where(ne(appleSubscriptions.status, 'revoked'))
      .orderBy(asc(appleSubscriptions.lastVerifiedAt), asc(appleSubscriptions.createdAt))
      .limit(limit);
  }

  async listTenantIdsWithApplePlan(conn: DbExecutor, limit: number): Promise<string[]> {
    const rows = await conn
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.planSource, 'apple_iap'))
      .orderBy(asc(tenants.updatedAt))
      .limit(limit);
    return rows.map((row) => row.id);
  }

  async insertSubscription(conn: DbExecutor, values: NewAppleSubscription): Promise<AppleSubscriptionRow> {
    const [row] = await conn.insert(appleSubscriptions).values(values).returning();
    return row!;
  }

  async updateSubscription(
    conn: DbExecutor,
    id: string,
    patch: AppleSubscriptionPatch,
  ): Promise<AppleSubscriptionRow> {
    const [row] = await conn
      .update(appleSubscriptions)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(appleSubscriptions.id, id))
      .returning();
    return row!;
  }

  async touchSubscriptionVerified(conn: DbExecutor, id: string, at: Date = new Date()): Promise<void> {
    await conn.update(appleSubscriptions).set({ lastVerifiedAt: at }).where(eq(appleSubscriptions.id, id));
  }

  async notificationExists(conn: DbExecutor, notificationUuid: string): Promise<boolean> {
    const [row] = await conn
      .select({ notificationUuid: appleSubscriptionNotifications.notificationUuid })
      .from(appleSubscriptionNotifications)
      .where(eq(appleSubscriptionNotifications.notificationUuid, notificationUuid))
      .limit(1);
    return Boolean(row);
  }

  /** Inserts the idempotency marker; returns false when `notificationUUID` was already recorded. */
  async insertNotification(conn: DbExecutor, values: NewAppleNotification): Promise<boolean> {
    const inserted = await conn
      .insert(appleSubscriptionNotifications)
      .values(values)
      .onConflictDoNothing({ target: appleSubscriptionNotifications.notificationUuid })
      .returning({ notificationUuid: appleSubscriptionNotifications.notificationUuid });
    return inserted.length > 0;
  }

  async setTenantPlan(
    conn: DbExecutor,
    tenantId: string,
    plan: string,
    planSource: 'default' | 'manual' | 'apple_iap',
  ): Promise<TenantRow | null> {
    const [row] = await conn
      .update(tenants)
      .set({ plan, planSource, updatedAt: new Date() })
      .where(eq(tenants.id, tenantId))
      .returning();
    return row ?? null;
  }
}
