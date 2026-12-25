import { index, jsonb, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { platformAdmins } from './platform-admins.js';

/**
 * Platform-level audit trail (no tenant). `audit_events.tenant_id` is NOT NULL, so admin
 * governance actions live in their own append-only table.
 */
export const platformAuditEvents = pgTable(
  'platform_audit_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorAdminId: uuid('actor_admin_id')
      .notNull()
      .references(() => platformAdmins.id),
    targetAdminId: uuid('target_admin_id')
      .notNull()
      .references(() => platformAdmins.id),
    action: varchar('action', { length: 80 }).notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('platform_audit_events_created_idx').on(table.createdAt),
    index('platform_audit_events_target_idx').on(table.targetAdminId),
  ],
);

export type PlatformAuditEventRow = typeof platformAuditEvents.$inferSelect;
