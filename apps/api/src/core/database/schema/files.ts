import { bigint, index, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';
import { users } from './users.js';

export const files = pgTable(
  'files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    /** Storage disk key: `tenants/<tenantId>/<visibility>/<uuid>.<ext>`. */
    key: varchar('key', { length: 255 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    contentType: varchar('content_type', { length: 80 }).notNull(),
    sha256: varchar('sha256', { length: 64 }),
    purpose: varchar('purpose', { length: 40 }).notNull(),
    visibility: varchar('visibility', { length: 10 }).notNull().default('private'),
    status: varchar('status', { length: 10 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('files_key_idx').on(table.key),
    index('files_tenant_status_idx').on(table.tenantId, table.status),
    index('files_tenant_purpose_created_idx').on(table.tenantId, table.purpose, table.createdAt),
  ],
);

export type FileRow = typeof files.$inferSelect;
export type NewFileRow = typeof files.$inferInsert;
/** Reservations for direct-to-storage uploads; `pending` rows hold quota until they expire or complete. */
export const fileUploadIntents = pgTable(
  'file_upload_intents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    key: varchar('key', { length: 255 }).notNull(),
    purpose: varchar('purpose', { length: 40 }).notNull(),
    visibility: varchar('visibility', { length: 10 }).notNull().default('private'),
    contentType: varchar('content_type', { length: 80 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('pending'),
    fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('file_upload_intents_key_idx').on(table.key),
    index('file_upload_intents_tenant_status_expires_idx').on(
      table.tenantId,
      table.status,
      table.expiresAt,
    ),
  ],
);

export type FileUploadIntentRow = typeof fileUploadIntents.$inferSelect;
export type NewFileUploadIntentRow = typeof fileUploadIntents.$inferInsert;
