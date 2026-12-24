import { pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

export const platformAdmins = pgTable('platform_admins', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: varchar('display_name', { length: 80 }),
  disabledAt: timestamp('disabled_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type PlatformAdminRow = typeof platformAdmins.$inferSelect;
export type NewPlatformAdminRow = typeof platformAdmins.$inferInsert;
