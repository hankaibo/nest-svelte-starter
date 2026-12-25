import { integer, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

export const platformAdmins = pgTable('platform_admins', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: varchar('display_name', { length: 80 }),
  /** `superadmin` manages platform admins; at least one active superadmin must remain. */
  role: varchar('role', { length: 20 }).notNull().default('admin'),
  disabledAt: timestamp('disabled_at', { withTimezone: true }),
  /** Consecutive failed password attempts; reset on success or lockout. */
  failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
  /** Temporary account lockout after too many failed sign-ins. */
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  /** Bumped on password reset / disable to invalidate all admin JWTs already issued. */
  tokenVersion: integer('token_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type PlatformAdminRow = typeof platformAdmins.$inferSelect;
export type NewPlatformAdminRow = typeof platformAdmins.$inferInsert;
