import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Outbox } from '@nestjs/outbox';
import { describe, expect, it, vi } from 'vitest';
import type { DrizzleDb } from '@core/database/database.js';
import type { SampleItemRow } from '@core/database/schema/index.js';
import type { Membership } from '@modules/tenants/membership.js';
import type { SampleRepository } from './sample.repository.js';
import { SAMPLE_CREATED_TOPIC, SAMPLE_SYNC_RESOURCE, SampleService } from './sample.service.js';
import type { SyncRecorder } from '@modules/sync/sync.recorder.js';

const TENANT_A = '22222222-2222-4222-8222-222222222222';
const TENANT_B = '33333333-3333-4333-8333-333333333333';
const ITEM_ID = '44444444-4444-4444-8444-444444444444';

const USER_ID = '11111111-1111-4111-8111-111111111111';

const user = (tenantId = TENANT_A): Membership => ({
  tenantId,
  userId: USER_ID,
  role: 'member',
});

const row: SampleItemRow = {
  id: ITEM_ID,
  tenantId: TENANT_A,
  createdBy: USER_ID,
  title: 'First item',
  content: 'Hello',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const setup = () => {
  const tx = { marker: 'tx' };
  const db = { transaction: vi.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)) };
  const repository = {
    create: vi.fn().mockResolvedValue(row),
    findAll: vi.fn().mockResolvedValue([[row], 1]),
    findOne: vi.fn().mockResolvedValue(row),
    update: vi.fn().mockResolvedValue(row),
    remove: vi.fn().mockResolvedValue(row),
  };
  const outbox = { add: vi.fn().mockResolvedValue(undefined) };
  const sync = {
    lockRecord: vi.fn().mockResolvedValue(undefined),
    record: vi.fn().mockResolvedValue({ version: 1, seq: 1n }),
  };
  const service = new SampleService(
    db as unknown as DrizzleDb,
    repository as unknown as SampleRepository,
    outbox as unknown as Outbox<unknown>,
    sync as unknown as SyncRecorder,
  );
  return { db, tx, repository, outbox, sync, service };
};

describe('SampleService', () => {
  it('creates an item and enqueues sample.created in the same transaction', async () => {
    const { db, tx, repository, outbox, sync, service } = setup();
    const result = await service.create(user(), { title: 'First item', content: 'Hello' });
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(sync.lockRecord).toHaveBeenCalledWith(tx, {
      tenantId: TENANT_A,
      resource: SAMPLE_SYNC_RESOURCE,
      recordId: expect.any(String),
    });
    expect(repository.create).toHaveBeenCalledWith(
      TENANT_A,
      USER_ID,
      { title: 'First item', content: 'Hello' },
      tx,
      expect.any(String),
    );
    expect(outbox.add).toHaveBeenCalledWith(tx, {
      topic: SAMPLE_CREATED_TOPIC,
      key: row.id,
      payload: { sampleItemId: row.id, tenantId: TENANT_A, createdBy: USER_ID, title: row.title },
    });
    expect(sync.record).toHaveBeenCalledWith(tx, {
      tenantId: TENANT_A,
      resource: SAMPLE_SYNC_RESOURCE,
      recordId: row.id,
      operation: 'upsert',
      payload: {
        id: row.id,
        tenantId: TENANT_A,
        createdBy: USER_ID,
        title: row.title,
        content: 'Hello',
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      },
      changedBy: USER_ID,
    });
    expect(result).toEqual({
      id: row.id,
      tenantId: TENANT_A,
      createdBy: USER_ID,
      title: 'First item',
      content: 'Hello',
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  });

  it('scopes list, read, update and delete to the current tenant', async () => {
    const { tx, repository, sync, service } = setup();
    await service.findAll(user(), { page: 1, limit: 20 });
    expect(repository.findAll).toHaveBeenCalledWith(TENANT_A, { page: 1, limit: 20 });
    await service.findOne(user(), ITEM_ID);
    expect(repository.findOne).toHaveBeenCalledWith(TENANT_A, ITEM_ID);
    await service.update(user(), ITEM_ID, { title: 'Updated' });
    expect(repository.update).toHaveBeenCalledWith(TENANT_A, ITEM_ID, { title: 'Updated' }, tx);
    expect(sync.record).toHaveBeenLastCalledWith(
      tx,
      expect.objectContaining({
        tenantId: TENANT_A,
        resource: SAMPLE_SYNC_RESOURCE,
        recordId: ITEM_ID,
        operation: 'upsert',
        changedBy: USER_ID,
      }),
    );
    await service.remove(user(), ITEM_ID);
    expect(repository.remove).toHaveBeenCalledWith(TENANT_A, ITEM_ID, tx);
    expect(sync.record).toHaveBeenLastCalledWith(tx, {
      tenantId: TENANT_A,
      resource: SAMPLE_SYNC_RESOURCE,
      recordId: ITEM_ID,
      operation: 'delete',
      payload: null,
      changedBy: USER_ID,
    });
  });

  it('maps cross-tenant misses to 404', async () => {
    const { repository, service } = setup();
    repository.findOne.mockResolvedValue(null);
    repository.update.mockResolvedValue(null);
    repository.remove.mockResolvedValue(null);
    await expect(service.findOne(user(TENANT_B), ITEM_ID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.update(user(TENANT_B), ITEM_ID, { title: 'X' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(user(TENANT_B), ITEM_ID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects a missing tenant context with 403', async () => {
    const { repository, service } = setup();
    await expect(service.findAll(null, { page: 1, limit: 20 })).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.findAll).not.toHaveBeenCalled();
  });
});
