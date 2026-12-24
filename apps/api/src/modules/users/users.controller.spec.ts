import type { StoredUpload } from '@nestjs/storage';
import { describe, expect, it, vi } from 'vitest';
import { FilesService } from '@modules/files/files.service.js';
import { UsersController } from './users.controller.js';
import { UsersRepository } from './users.repository.js';

describe('UsersController.uploadAvatar', () => {
  it('removes the newly uploaded file when the database update fails', async () => {
    const users = {
      findById: vi.fn().mockResolvedValue(null),
      updateAvatarKey: vi.fn().mockRejectedValue(new Error('db down')),
    } as unknown as UsersRepository;
    const filesService = {
      removeKey: vi.fn().mockResolvedValue(undefined),
    } as unknown as FilesService;
    const controller = new UsersController(users, filesService);
    const file = { key: 'new.png' } as StoredUpload;

    await expect(controller.uploadAvatar('u1', file)).rejects.toThrow('db down');
    expect(filesService.removeKey).toHaveBeenCalledWith('new.png');
  });
});
