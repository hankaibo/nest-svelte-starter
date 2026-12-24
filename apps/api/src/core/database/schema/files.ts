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