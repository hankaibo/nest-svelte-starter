import {
  bigserial,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';
import { users } from './users.js';

/** Per-(tenant, resource, record) sync version; incremented by every recorded change. */
export const syncRecords = pgTable(
  'sync_records',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    resource: varchar('resource', { length: 60 }).notNull(),
    recordId: uuid('record_id').notNull(),
    version: integer('version').notNull().default(0),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.tenantId, table.resource, table.recordId] })],
);

/**
 * Append-only change feed. `seq` is a globally monotonic cursor; clients pull with
 * `seq > cursor`. Deletes are kept as tombstones with `payload = null`.
 */
export const syncChanges = pgTable(
  'sync_changes',
  {
    seq: bigserial('seq', { mode: 'bigint' }).notNull().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    resource: varchar('resource', { length: 60 }).notNull(),
    recordId: uuid('record_id').notNull(),
    operation: varchar('operation', { length: 10 }).notNull(),
    version: integer('version').notNull(),
    payload: jsonb('payload').$type<unknown>(),
    changedBy: uuid('changed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('sync_changes_tenant_seq_idx').on(table.tenantId, table.seq),
    index('sync_changes_tenant_resource_seq_idx').on(table.tenantId, table.resource, table.seq),
  ],
);

/** Push idempotency results, keyed per tenant by client-supplied `idempotencyKey`. */
export const syncMutations = pgTable(
  'sync_mutations',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    idempotencyKey: varchar('idempotency_key', { length: 100 }).notNull(),
    resource: varchar('resource', { length: 60 }).notNull(),
    recordId: uuid('record_id').notNull(),
    operation: varchar('operation', { length: 10 }).notNull(),
    /** SHA-256 over the request shape (resource/recordId/operation/baseVersion/payload). */
    requestHash: varchar('request_hash', { length: 64 }),
    response: jsonb('response').$type<unknown>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.tenantId, table.idempotencyKey] })],
);

export type SyncRecordRow = typeof syncRecords.$inferSelect;
export type SyncChangeRow = typeof syncChanges.$inferSelect;
export type SyncMutationRow = typeof syncMutations.$inferSelect;
