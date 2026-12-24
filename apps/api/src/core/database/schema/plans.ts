import { boolean, jsonb, pgTable, timestamp, varchar } from 'drizzle-orm/pg-core';
import type { PlanLimits } from '@starter/contracts';

export const plans = pgTable('plans', {
  code: varchar('code', { length: 40 }).primaryKey(),
  name: varchar('name', { length: 80 }).notNull(),
  limits: jsonb('limits').$type<PlanLimits>().notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type PlanRow = typeof plans.$inferSelect;
export type NewPlanRow = typeof plans.$inferInsert;