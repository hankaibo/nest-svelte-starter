import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { NotesService, NOTE_CREATED_TOPIC } from './notes.service.js';

describe('NotesService', () => {
  const userId = 'user-1';

  const createService = () => {
    const inserted = {
      id: 'note-1',
      userId,
      title: 'Hello',
      content: 'world',
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const tx = {
      insert: vi.fn(() => ({ values: vi.fn(() => ({ returning: vi.fn(async () => [inserted]) })) })),
    };

    const db: any = {
      transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)),
      select: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };

    const outbox = { add: vi.fn(async () => undefined) };

    return { service: new NotesService(db, outbox as any), db, tx, outbox, inserted };
  };

  it('writes the note and its outbox message in one transaction', async () => {
    const { service, tx, outbox, db, inserted } = createService();

    const note = await service.create(userId, { title: 'Hello', content: 'world' });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(note).toMatchObject({ id: 'note-1', userId, title: 'Hello', content: 'world' });
    expect(outbox.add).toHaveBeenCalledWith(tx, {
      topic: NOTE_CREATED_TOPIC,
      key: 'note-1',
      payload: { noteId: 'note-1', userId, title: 'Hello' },
    });
    expect(inserted).toBeTruthy();
  });

  it('rolls the whole transaction back when the outbox write fails', async () => {
    const { service, outbox, db } = createService();
    outbox.add.mockRejectedValueOnce(new Error('outbox down'));

    await expect(service.create(userId, { title: 'Hello' })).rejects.toThrow('outbox down');
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });

  it('hides other users’ notes behind 404', async () => {
    const { service, db } = createService();
    const builder: any = {
      from: vi.fn(() => builder),
      where: vi.fn(() => builder),
      limit: vi.fn(async () => []),
    };
    db.select.mockReturnValue(builder);

    await expect(service.findOne(userId, 'note-x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('does not update a note the user does not own', async () => {
    const { service, db } = createService();
    const builder: any = {
      set: vi.fn(() => builder),
      where: vi.fn(() => builder),
      returning: vi.fn(async () => []),
    };
    db.update.mockReturnValue(builder);

    await expect(service.update(userId, 'note-x', { title: 'New' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
