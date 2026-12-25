import { boolean, index, integer, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';
import { users } from './users.js';

export const aiProviders = pgTable('ai_providers', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: varchar('name', { length: 60 }).notNull(),
  kind: varchar('kind', { length: 30 }).notNull().default('openai-compatible'),
  baseUrl: varchar('base_url', { length: 255 }).notNull(),
  /** AES-256-GCM ciphertext produced by AiKeyCipher; never returned by the API. */
  apiKeyCiphertext: text('api_key_ciphertext').notNull(),
  apiKeyLast4: varchar('api_key_last4', { length: 4 }),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const aiFeatures = pgTable(
  'ai_features',
  {
    code: varchar('code', { length: 60 }).primaryKey(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => aiProviders.id, { onDelete: 'restrict' }),
    model: varchar('model', { length: 80 }).notNull(),
    maxOutputTokens: integer('max_output_tokens'),
    timeoutMs: integer('timeout_ms').notNull().default(30_000),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('ai_features_provider_idx').on(table.providerId)],
);

export const aiUsageEvents = pgTable(
  'ai_usage_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    feature: varchar('feature', { length: 60 }).notNull(),
    /** Provider kind snapshot, e.g. `openai-compatible`. */
    provider: varchar('provider', { length: 60 }),
    model: varchar('model', { length: 80 }),
    /** `pending` (reserved before the provider call) | `ok` | `error` | `quota_denied`. */
    status: varchar('status', { length: 20 }).notNull(),
    /** Token budget reserved on the `'*'` counter row while this call was in flight. */
    reservedTokens: integer('reserved_tokens').notNull().default(0),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    totalTokens: integer('total_tokens').notNull().default(0),
    latencyMs: integer('latency_ms'),
    requestId: varchar('request_id', { length: 80 }),
    errorCode: varchar('error_code', { length: 60 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('ai_usage_events_tenant_created_idx').on(table.tenantId, table.createdAt),
    index('ai_usage_events_tenant_feature_created_idx').on(table.tenantId, table.feature, table.createdAt),
    index('ai_usage_events_status_created_idx').on(table.status, table.createdAt),
  ],
);

export type AiProviderRow = typeof aiProviders.$inferSelect;
export type AiFeatureRow = typeof aiFeatures.$inferSelect;
export type AiUsageEventRow = typeof aiUsageEvents.$inferSelect;