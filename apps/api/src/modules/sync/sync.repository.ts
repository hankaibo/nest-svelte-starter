import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { SyncOperation, SyncPushResult } from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import {
  syncChanges,
  syncMutations,
  syncRecords,
  type SyncChangeRow,
} from '@core/database/schema/index.js';

export interface AppendSyncChangeInput {
  tenantId: string;
  resource: string;
  recordId: string;
  operation: SyncOperation;
  payload: unknown;
  changedBy?: string | null;
}

export interface AppendSyncChangeResult {
  version: number;
  seq: bigint;
}

@Injectable()
export class SyncRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async findMutation(
    conn: DbExecutor,
    tenantId: string,
    idempotencyKey: string,
  ): Promise<SyncPushResult | null> {
    const [row] = await conn
      .select({ response: syncMutations.response })
      .from(syncMutations)
      .where(
        and(eq(syncMutations.tenantId, tenantId), eq(syncMutations.idempotencyKey, idempotencyKey)),
      )
      .limit(1);
    return (row?.response as SyncPushResult | undefined) ?? null;
  }

  async insertMutation(
    conn: DbExecutor,
    values: {
      tenantId: string;
      idempotencyKey: string;
      resource: string;
      recordId: string;
      operation: SyncOperation;
      response: SyncPushResult;
    },
  ): Promise<void> {
    await conn.insert(syncMutations).values(values);
  }

  async currentVersion(
    conn: DbExecutor,
    tenantId: string,
    resource: string,
    recordId: string,
  ): Promise<number> {
    const [row] = await conn
      .select({ version: syncRecords.version })
      .from(syncRecords)
      .where(
        and(
          eq(syncRecords.tenantId, tenantId),
          eq(syncRecords.resource, resource),
          eq(syncRecords.recordId, recordId),
        ),
      )
      .limit(1);
    return row?.version ?? 0;
  }

  /**
   * Atomically increments the record version and appends one change-feed row.
   * Normal REST writes and sync pushes both go through here, so the feed is complete.
   */
  async appendChange(
    conn: DbExecutor,
    input: AppendSyncChangeInput,
  ): Promise<AppendSyncChangeResult> {
    const now = new Date();
    const isDelete = input.operation === 'delete';
    const [record] = await conn
      .insert(syncRecords)
      .values({
        tenantId: input.tenantId,
        resource: input.resource,
        recordId: input.recordId,
        version: 1,
        deletedAt: isDelete ? now : null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [syncRecords.tenantId, syncRecords.resource, syncRecords.recordId],
        set: {
          version: sql`${syncRecords.version} + 1`,
          deletedAt: isDelete ? now : null,
          updatedAt: now,
        },
      })
      .returning({ version: syncRecords.version });
    if (!record) throw new Error('Failed to allocate sync version');

    const [change] = await conn
      .insert(syncChanges)
      .values({
        tenantId: input.tenantId,
        resource: input.resource,
        recordId: input.recordId,
        operation: input.operation,
        version: record.version,
        payload: isDelete ? null : (input.payload ?? null),
        changedBy: input.changedBy ?? null,
      })
      .returning({ seq: syncChanges.seq });
    if (!change) throw new Error('Failed to append sync change');

    return { version: record.version, seq: change.seq };
  }

  async listChanges(
    tenantId: string,
    since: bigint,
    limit: number,
    resources: string[],
  ): Promise<SyncChangeRow[]> {
    const conditions = [eq(syncChanges.tenantId, tenantId), gt(syncChanges.seq, since)];
    if (resources.length > 0) conditions.push(inArray(syncChanges.resource, resources));
    return this.db
      .select()
      .from(syncChanges)
      .where(and(...conditions))
      .orderBy(asc(syncChanges.seq))
      .limit(limit + 1);
  }
}
