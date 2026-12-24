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
import type { AuthUser } from '@modules/tenant-auth/tenant-auth.types.js';
import { requireTenantId } from '@modules/tenants/tenant-context.js';
import { SampleRepository, type SampleExecutor } from './sample.repository.js';

export const SAMPLE_CREATED_TOPIC = 'sample.created';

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
  ) {}

  async create(user: AuthUser | null, dto: CreateSampleItemInput): Promise<SampleItem> {
    const tenantId = requireTenantId(user);
    const row = await this.db.transaction(async (tx) => {
      const created = await this.repository.create(tenantId, user!.id, dto, tx);
      await this.outbox.add(tx, {
        topic: SAMPLE_CREATED_TOPIC,
        key: created.id,
        payload: {
          sampleItemId: created.id,
          tenantId: created.tenantId,
          createdBy: created.createdBy ?? user!.id,
          title: created.title,
        } satisfies SampleCreatedPayload,
      });
      return created;
    });
    return toSampleItem(row);
  }

  async findAll(
    user: AuthUser | null,
    query: QuerySampleItemsInput,
  ): Promise<[SampleItem[], number]> {
    const [rows, total] = await this.repository.findAll(requireTenantId(user), query);
    return [rows.map(toSampleItem), total];
  }

  async findOne(user: AuthUser | null, id: string): Promise<SampleItem> {
    const row = await this.repository.findOne(requireTenantId(user), id);
    if (!row) throw new NotFoundException('Sample item not found');
    return toSampleItem(row);
  }

  async update(
    user: AuthUser | null,
    id: string,
    patch: UpdateSampleItemInput,
  ): Promise<SampleItem> {
    const row = await this.repository.update(requireTenantId(user), id, patch);
    if (!row) throw new NotFoundException('Sample item not found');
    return toSampleItem(row);
  }

  async remove(user: AuthUser | null, id: string): Promise<void> {
    const row = await this.repository.remove(requireTenantId(user), id);
    if (!row) throw new NotFoundException('Sample item not found');
  }
}
