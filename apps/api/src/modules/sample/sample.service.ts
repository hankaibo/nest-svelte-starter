import { randomUUID } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type {
  CreateSampleItemInput,
  QuerySampleItemsInput,
  SampleItem,
  UpdateSampleItemInput,
} from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import type { SampleItemRow } from '@core/database/schema/index.js';
import type { Membership } from '@modules/tenants/membership.js';
import { requireTenantId } from '@modules/tenants/tenant-context.js';
import { SyncRecorder } from '@modules/sync/sync.recorder.js';
import { SampleRepository, type SampleExecutor } from './sample.repository.js';

export const SAMPLE_CREATED_TOPIC = 'sample.created';
export const SAMPLE_SYNC_RESOURCE = 'sample_item';

export interface SampleCreatedPayload {
  sampleItemId: string;
  tenantId: string;
  createdBy: string;
  title: string;
}

export const toSampleItem = (row: SampleItemRow): SampleItem => ({
  id: row.id,
  tenantId: row.tenantId,
  createdBy: row.createdBy ?? null,
  title: row.title,
  content: row.content ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

@Injectable()
export class SampleService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly repository: SampleRepository,
    private readonly outbox: Outbox<SampleExecutor>,
    private readonly sync: SyncRecorder,
  ) {}

  async create(membership: Membership | null | undefined, dto: CreateSampleItemInput): Promise<SampleItem> {
    const tenantId = requireTenantId(membership);
    const userId = membership!.userId;
    const row = await this.db.transaction(async (tx) => {
      // Reserve the record lock up front so REST writes and sync pushes acquire locks in the
      // same order (advisory record lock -> business row) and cannot deadlock each other.
      const id = randomUUID();
      await this.sync.lockRecord(tx, {
        tenantId,
        resource: SAMPLE_SYNC_RESOURCE,
        recordId: id,
      });
      const created = await this.repository.create(tenantId, userId, dto, tx, id);
      await this.outbox.add(tx, {
        topic: SAMPLE_CREATED_TOPIC,
        key: created.id,
        payload: {
          sampleItemId: created.id,
          tenantId: created.tenantId,
          createdBy: created.createdBy ?? userId,
          title: created.title,
        } satisfies SampleCreatedPayload,
      });
      await this.sync.record(tx, {
        tenantId,
        resource: SAMPLE_SYNC_RESOURCE,
        recordId: created.id,
        operation: 'upsert',
        payload: toSampleItem(created),
        changedBy: userId,
      });
      return created;
    });
    return toSampleItem(row);
  }

  async findAll(
    membership: Membership | null | undefined,
    query: QuerySampleItemsInput,
  ): Promise<[SampleItem[], number]> {
    const [rows, total] = await this.repository.findAll(requireTenantId(membership), query);
    return [rows.map(toSampleItem), total];
  }

  async findOne(membership: Membership | null | undefined, id: string): Promise<SampleItem> {
    const row = await this.repository.findOne(requireTenantId(membership), id);
    if (!row) throw new NotFoundException('Sample item not found');
    return toSampleItem(row);
  }

  async update(
    membership: Membership | null | undefined,
    id: string,
    patch: UpdateSampleItemInput,
  ): Promise<SampleItem> {
    const tenantId = requireTenantId(membership);
    const userId = membership!.userId;
    const row = await this.db.transaction(async (tx) => {
      await this.sync.lockRecord(tx, {
        tenantId,
        resource: SAMPLE_SYNC_RESOURCE,
        recordId: id,
      });
      const updated = await this.repository.update(tenantId, id, patch, tx);
      if (!updated) return null;
      await this.sync.record(tx, {
        tenantId,
        resource: SAMPLE_SYNC_RESOURCE,
        recordId: updated.id,
        operation: 'upsert',
        payload: toSampleItem(updated),
        changedBy: userId,
      });
      return updated;
    });
    if (!row) throw new NotFoundException('Sample item not found');
    return toSampleItem(row);
  }

  async remove(membership: Membership | null | undefined, id: string): Promise<void> {
    const tenantId = requireTenantId(membership);
    const userId = membership!.userId;
    const row = await this.db.transaction(async (tx) => {
      await this.sync.lockRecord(tx, {
        tenantId,
        resource: SAMPLE_SYNC_RESOURCE,
        recordId: id,
      });
      const deleted = await this.repository.remove(tenantId, id, tx);
      if (!deleted) return null;
      await this.sync.record(tx, {
        tenantId,
        resource: SAMPLE_SYNC_RESOURCE,
        recordId: deleted.id,
        operation: 'delete',
        payload: null,
        changedBy: userId,
      });
      return deleted;
    });
    if (!row) throw new NotFoundException('Sample item not found');
  }
}
