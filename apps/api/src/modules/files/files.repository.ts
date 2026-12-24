import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import { files, tenants, tenantUsage, type FileRow } from '@core/database/schema/index.js';
import type { FileCursor } from './files.cursor.js';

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