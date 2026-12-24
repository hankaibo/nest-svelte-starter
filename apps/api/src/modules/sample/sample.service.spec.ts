import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Outbox } from '@nestjs/outbox';
import { describe, expect, it, vi } from 'vitest';
import type { DrizzleDb } from '@core/database/database.js';
import type { SampleItemRow } from '@core/database/schema/index.js';
import type { AuthUser } from '@modules/tenant-auth/tenant-auth.types.js';
import type { SampleRepository } from './sample.repository.js';
import { SAMPLE_CREATED_TOPIC, SampleService } from './sample.service.js';

const TENANT_A = '22222222-2222-4222-8222-222222222222';
const TENANT_B = '33333333-3333-4333-8333-333333333333';
const ITEM_ID = '44444444-4444-4444-8444-444444444444';

const user = (tenantId = TENANT_A): AuthUser => ({
  id: '11111111-1111-4111-8111-111111111111',
  displayName: 'Owner',
  tenantId,
  role: 'owner',
  avatarKey: null,
  avatarUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
});

const row: SampleItemRow = {
  id: ITEM_ID,
  tenantId: TENANT_A,
  createdBy: user().id,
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
  const service = new SampleService(
    db as unknown as DrizzleDb,
    repository as unknown as SampleRepository,
    outbox as unknown as Outbox<unknown>,
  );
  return { db, tx, repository, outbox, service };
};

describe('SampleService', () => {
  it('creates an item and enqueues sample.created in the same transaction', async () => {
    const { db, tx, repository, outbox, service } = setup();
    const result = await service.create(user(), { title: 'First item', content: 'Hello' });
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(repository.create).toHaveBeenCalledWith(TENANT_A, user().id, { title: 'First item', content: 'Hello' }, tx);
    expect(outbox.add).toHaveBeenCalledWith(tx, {
      topic: SAMPLE_CREATED_TOPIC,
      key: row.id,
      payload: { sampleItemId: row.id, tenantId: TENANT_A, createdBy: user().id, title: row.title },
    });
    expect(result).toEqual({
      id: row.id,
      tenantId: TENANT_A,
      createdBy: user().id,
      title: 'First item',
      content: 'Hello',
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  });

  it('scopes list, read, update and delete to the current tenant', async () => {
    const { repository, service } = setup();
    await service.findAll(user(), { page: 1, limit: 20 });
    expect(repository.findAll).toHaveBeenCalledWith(TENANT_A, { page: 1, limit: 20 });
    await service.findOne(user(), ITEM_ID);
    expect(repository.findOne).toHaveBeenCalledWith(TENANT_A, ITEM_ID);
    await service.update(user(), ITEM_ID, { title: 'Updated' });
    expect(repository.update).toHaveBeenCalledWith(TENANT_A, ITEM_ID, { title: 'Updated' });
    await service.remove(user(), ITEM_ID);
    expect(repository.remove).toHaveBeenCalledWith(TENANT_A, ITEM_ID);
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
