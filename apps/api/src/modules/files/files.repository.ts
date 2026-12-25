import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import {
  fileUploadIntents,
  files,
  tenants,
  tenantUsage,
  users,
  type FileRow,
  type FileUploadIntentRow,
} from '@core/database/schema/index.js';
import type { FileCursor } from './files.cursor.js';

export interface InsertFileUploadIntentValues {
  tenantId: string;
  uploadedBy: string;
  key: string;
  purpose: string;
  visibility: string;
  contentType: string;
  sizeBytes: number;
  expiresAt: Date;
}

export interface InsertFileValues {
  tenantId: string;
  uploadedBy: string | null;
  key: string;
  sizeBytes: number;
  contentType: string;
  sha256: string | null;
  purpose: string;
  visibility: string;
}

@Injectable()
export class FilesRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /** Serializes quota accounting (uploads/deletes) for one tenant. */
  async lockTenant(conn: DbExecutor, tenantId: string): Promise<void> {
    await conn.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId)).for('update');
  }

  async insertUploadIntent(
    conn: DbExecutor,
    values: InsertFileUploadIntentValues,
  ): Promise<FileUploadIntentRow> {
    const [row] = await conn.insert(fileUploadIntents).values(values).returning();
    return row!;
  }

  async findUploadIntentById(
    tenantId: string,
    id: string,
    conn: DbExecutor = this.db,
    forUpdate = false,
  ): Promise<FileUploadIntentRow | null> {
    const query = conn
      .select()
      .from(fileUploadIntents)
      .where(and(eq(fileUploadIntents.tenantId, tenantId), eq(fileUploadIntents.id, id)))
      .limit(1);
    const [row] = forUpdate ? await query.for('update') : await query;
    return row ?? null;
  }

  /** Pending, unexpired upload reservations for quota checks; optionally exclude one intent. */
  async sumReservedBytes(
    tenantId: string,
    conn: DbExecutor = this.db,
    excludeIntentId?: string,
  ): Promise<number> {
    const conditions: SQL[] = [
      eq(fileUploadIntents.tenantId, tenantId),
      eq(fileUploadIntents.status, 'pending'),
      sql`${fileUploadIntents.expiresAt} > now()`,
    ];
    if (excludeIntentId) {
      conditions.push(sql`${fileUploadIntents.id} <> ${excludeIntentId}::uuid`);
    }
    const [row] = await conn
      .select({ reserved: sql<number>`coalesce(sum(${fileUploadIntents.sizeBytes}), 0)::bigint` })
      .from(fileUploadIntents)
      .where(and(...conditions));
    return Number(row?.reserved ?? 0);
  }

  async markUploadIntentCompleted(
    conn: DbExecutor,
    tenantId: string,
    id: string,
    fileId: string,
  ): Promise<void> {
    await conn
      .update(fileUploadIntents)
      .set({ status: 'completed', fileId, completedAt: new Date() })
      .where(
        and(
          eq(fileUploadIntents.tenantId, tenantId),
          eq(fileUploadIntents.id, id),
          eq(fileUploadIntents.status, 'pending'),
        ),
      );
  }

  async markUploadIntentCancelled(conn: DbExecutor, tenantId: string, id: string): Promise<void> {
    await conn
      .update(fileUploadIntents)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(fileUploadIntents.tenantId, tenantId),
          eq(fileUploadIntents.id, id),
          eq(fileUploadIntents.status, 'pending'),
        ),
      );
  }

  /** Locks and marks expired pending intents so maintenance can enqueue object cleanup. */
  async claimExpiredUploadIntents(
    conn: DbExecutor,
    limit: number,
  ): Promise<FileUploadIntentRow[]> {
    const rows = await conn
      .select()
      .from(fileUploadIntents)
      .where(
        and(
          eq(fileUploadIntents.status, 'pending'),
          sql`${fileUploadIntents.expiresAt} <= now()`,
        ),
      )
      .orderBy(fileUploadIntents.expiresAt, fileUploadIntents.id)
      .limit(limit)
      .for('update', { skipLocked: true });
    if (rows.length === 0) return rows;
    for (const row of rows) {
      await conn
        .update(fileUploadIntents)
        .set({ status: 'expired' })
        .where(and(eq(fileUploadIntents.id, row.id), eq(fileUploadIntents.status, 'pending')));
    }
    return rows;
  }

  /** Pending keys for a tenant being deleted, so their objects are cleaned up with the tenant. */
  async listPendingUploadIntentKeys(
    conn: DbExecutor,
    tenantId: string,
  ): Promise<Array<{ id: string; key: string }>> {
    return conn
      .select({ id: fileUploadIntents.id, key: fileUploadIntents.key })
      .from(fileUploadIntents)
      .where(
        and(eq(fileUploadIntents.tenantId, tenantId), eq(fileUploadIntents.status, 'pending')),
      );
  }

  async findStorageBytes(tenantId: string, conn: DbExecutor = this.db): Promise<number> {
    const [row] = await conn
      .select({ storageBytes: tenantUsage.storageBytes })
      .from(tenantUsage)
      .where(eq(tenantUsage.tenantId, tenantId))
      .limit(1);
    return row?.storageBytes ?? 0;
  }

  async setStorageBytes(conn: DbExecutor, tenantId: string, storageBytes: number): Promise<void> {
    await conn
      .insert(tenantUsage)
      .values({ tenantId, storageBytes, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: tenantUsage.tenantId,
        set: { storageBytes, updatedAt: new Date() },
      });
  }

  async insertFile(conn: DbExecutor, values: InsertFileValues): Promise<FileRow> {
    const [row] = await conn.insert(files).values(values).returning();
    return row!;
  }

  async findActiveById(tenantId: string, id: string, conn: DbExecutor = this.db): Promise<FileRow | null> {
    const [row] = await conn
      .select()
      .from(files)
      .where(and(eq(files.tenantId, tenantId), eq(files.id, id), eq(files.status, 'active')))
      .limit(1);
    return row ?? null;
  }

  async isActiveAvatarKey(key: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.avatarKey, key), isNull(users.disabledAt)))
      .limit(1);
    return Boolean(row);
  }

  async findActivePublicByKey(key: string): Promise<FileRow | null> {
    const [row] = await this.db
      .select()
      .from(files)
      .where(and(eq(files.key, key), eq(files.status, 'active'), eq(files.visibility, 'public')))
      .limit(1);
    return row ?? null;
  }

  async softDelete(conn: DbExecutor, tenantId: string, id: string): Promise<FileRow | null> {
    const [row] = await conn
      .update(files)
      .set({ status: 'deleted', deletedAt: new Date() })
      .where(and(eq(files.tenantId, tenantId), eq(files.id, id), eq(files.status, 'active')))
      .returning();
    return row ?? null;
  }

  /** One keyset page, newest first; returns up to `limit + 1` rows so the caller can detect a next page. */
  async list(
    tenantId: string,
    query: { purpose?: string; cursor?: FileCursor; limit: number },
  ): Promise<FileRow[]> {
    const conditions: SQL[] = [eq(files.tenantId, tenantId), eq(files.status, 'active')];
    if (query.purpose) conditions.push(eq(files.purpose, query.purpose));
    if (query.cursor) {
      conditions.push(
        sql`(${files.createdAt}, ${files.id}) < (${query.cursor.createdAt.toISOString()}::timestamptz, ${query.cursor.id}::uuid)`,
      );
    }
    return this.db
      .select()
      .from(files)
      .where(and(...conditions))
      .orderBy(desc(files.createdAt), desc(files.id))
      .limit(query.limit + 1);
  }

  /**
   * Recomputes `tenant_usage.storage_bytes` from active files for every tenant.
   * Only rows that drifted are updated; returns the number of repaired tenants.
   */
  async reconcileStorageUsage(): Promise<number> {
    const result = await this.db.execute(sql`
      INSERT INTO tenant_usage (tenant_id, storage_bytes, updated_at)
      SELECT t.id, COALESCE(SUM(f.size_bytes), 0)::bigint, now()
      FROM tenants t
      LEFT JOIN files f ON f.tenant_id = t.id AND f.status = 'active'
      GROUP BY t.id
      ON CONFLICT (tenant_id) DO UPDATE
      SET storage_bytes = EXCLUDED.storage_bytes, updated_at = now()
      WHERE tenant_usage.storage_bytes <> EXCLUDED.storage_bytes
    `);
    return result.rowCount ?? 0;
  }
}