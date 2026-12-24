import {
  bigint,
  char,
  index,
  integer,
  pgTable,
  primaryKey,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

/** Manual limit bumps for one tenant (beta testers, compensation, offline deals). */
export const tenantQuotaOverrides = pgTable(
  'tenant_quota_overrides',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    key: varchar('key', { length: 40 }).notNull(),
    value: bigint('value', { mode: 'number' }).notNull(),
    note: varchar('note', { length: 200 }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('tenant_quota_overrides_tenant_key_idx').on(table.tenantId, table.key)],
);

/** Storage ledger; P2 keeps `storageBytes = SUM(active files.sizeBytes)` in the same tx as file writes. */
export const tenantUsage = pgTable('tenant_usage', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  storageBytes: bigint('storage_bytes', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Monthly AI ledger rows (feature '*' is the tenant total); P3 writes them from `onUsage`. */
export const aiUsageCounters = pgTable(
  'ai_usage_counters',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    period: char('period', { length: 7 }).notNull(),
    feature: varchar('feature', { length: 60 }).notNull().default('*'),
    calls: integer('calls').notNull().default(0),
    inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' }).notNull().default(0),
    totalTokens: bigint('total_tokens', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.period, table.feature] }),
    index('ai_usage_counters_tenant_period_idx').on(table.tenantId, table.period),
  ],
);

export type TenantQuotaOverrideRow = typeof tenantQuotaOverrides.$inferSelect;
export type NewTenantQuotaOverrideRow = typeof tenantQuotaOverrides.$inferInsert;
export type TenantUsageRow = typeof tenantUsage.$inferSelect;
export type AiUsageCounterRow = typeof aiUsageCounters.$inferSelect;