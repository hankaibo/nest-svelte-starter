import { boolean, index, jsonb, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

/**
 * One row per Apple `originalTransactionId` subscription chain.
 * `tenantId` is the current binding owner; a chain still granting paid access cannot
 * be rebound to a different tenant.
 */
export const appleSubscriptions = pgTable(
  'apple_subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    originalTransactionId: varchar('original_transaction_id', { length: 128 }).notNull(),
    lastTransactionId: varchar('last_transaction_id', { length: 128 }).notNull(),
    productId: varchar('product_id', { length: 200 }).notNull(),
    plan: varchar('plan', { length: 40 }).notNull(),
    status: varchar('status', { length: 24 }).notNull(),
    environment: varchar('environment', { length: 20 }).notNull(),
    appAccountToken: uuid('app_account_token'),
    autoRenewStatus: boolean('auto_renew_status').notNull().default(true),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    gracePeriodExpiresAt: timestamp('grace_period_expires_at', { withTimezone: true }),
    signedDate: timestamp('signed_date', { withTimezone: true }),
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('apple_subscriptions_original_tx_idx').on(table.originalTransactionId),
    index('apple_subscriptions_tenant_created_idx').on(table.tenantId, table.createdAt),
    index('apple_subscriptions_last_verified_idx').on(table.lastVerifiedAt),
  ],
);

/**
 * Processed App Store Server Notifications V2 (`notificationUUID` is the idempotency key).
 * `tenantId` is nullable so late notifications for dissolved tenants still deduplicate.
 */
export const appleSubscriptionNotifications = pgTable(
  'apple_subscription_notifications',
  {
    notificationUuid: varchar('notification_uuid', { length: 64 }).primaryKey(),
    notificationType: varchar('notification_type', { length: 64 }).notNull(),
    subtype: varchar('subtype', { length: 64 }),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    originalTransactionId: varchar('original_transaction_id', { length: 128 }),
    environment: varchar('environment', { length: 20 }),
    /** `applied` | `ignored_stale` | `unknown_acked`. */
    result: varchar('result', { length: 32 }).notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    signedDate: timestamp('signed_date', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('apple_subscription_notifications_tenant_created_idx').on(table.tenantId, table.createdAt),
    index('apple_subscription_notifications_original_tx_idx').on(table.originalTransactionId),
  ],
);

export type AppleSubscriptionRow = typeof appleSubscriptions.$inferSelect;
export type AppleSubscriptionNotificationRow = typeof appleSubscriptionNotifications.$inferSelect;
