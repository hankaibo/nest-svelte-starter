import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { sampleItems, type SampleItemRow } from '@core/database/schema/index.js';
import type { CreateSampleItemInput, QuerySampleItemsInput, UpdateSampleItemInput } from '@starter/contracts';
import type { TenantAuthExecutor } from '@modules/tenant-auth/tenant-auth.repository.js';

export type SampleExecutor = DrizzleDb | TenantAuthExecutor;

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&');

@Injectable()
export class SampleRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /** Every query is anchored on tenantId; no unscoped reads or writes exist. */
  async create(
    tenantId: string,
    createdBy: string,
    dto: CreateSampleItemInput,
    conn: SampleExecutor = this.db,
    id?: string,
  ): Promise<SampleItemRow> {
    const [row] = await conn
      .insert(sampleItems)
      .values({ ...(id ? { id } : {}), tenantId, createdBy, title: dto.title, content: dto.content ?? null })
      .returning();
    return row!;
  }

  async findAll(tenantId: string, query: QuerySampleItemsInput): Promise<[SampleItemRow[], number]> {
    const conditions: SQL[] = [eq(sampleItems.tenantId, tenantId)];
    const term = query.search?.trim();
    if (term) {
      conditions.push(ilike(sampleItems.title, `%${escapeLike(term)}%`));
    }
    const where = and(...conditions);
    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select()
        .from(sampleItems)
        .where(where)
        .orderBy(desc(sampleItems.updatedAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
      this.db.select({ count: sql<number>`count(*)::int` }).from(sampleItems).where(where),
    ]);
    return [rows, count];
  }

  async exportAll(tenantId: string): Promise<SampleItemRow[]> {
    return this.db
      .select()
      .from(sampleItems)
      .where(eq(sampleItems.tenantId, tenantId))
      .orderBy(sampleItems.createdAt, sampleItems.id);
  }

  async findOne(tenantId: string, id: string): Promise<SampleItemRow | null> {
    const [row] = await this.db
      .select()
      .from(sampleItems)
      .where(and(eq(sampleItems.id, id), eq(sampleItems.tenantId, tenantId)))
      .limit(1);
    return row ?? null;
  }

  async update(
    tenantId: string,
    id: string,
    patch: UpdateSampleItemInput,
    conn: SampleExecutor = this.db,
  ): Promise<SampleItemRow | null> {
    const values: Partial<typeof sampleItems.$inferInsert> = {};
    if (patch.title !== undefined) values.title = patch.title;
    if (patch.content !== undefined) values.content = patch.content;
    if (patch.title !== undefined || patch.content !== undefined) {
      values.updatedAt = new Date();
    }
    const [row] = await conn
      .update(sampleItems)
      .set(values)
      .where(and(eq(sampleItems.id, id), eq(sampleItems.tenantId, tenantId)))
      .returning();
    return row ?? null;
  }

  async remove(
    tenantId: string,
    id: string,
    conn: SampleExecutor = this.db,
  ): Promise<SampleItemRow | null> {
    const [row] = await conn
      .delete(sampleItems)
      .where(and(eq(sampleItems.id, id), eq(sampleItems.tenantId, tenantId)))
      .returning();
    return row ?? null;
  }
}
