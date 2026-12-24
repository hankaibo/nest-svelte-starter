import { InMemoryDisk, Storage } from '@nestjs/storage';
import { describe, expect, it } from 'vitest';
import { FilesService } from './files.service.js';

// publicUrl/removeKey only touch the storage disk; the remaining dependencies are unused here.
function serviceWithDisk(): { service: FilesService; disk: InMemoryDisk } {
  const disk = new InMemoryDisk({ publicUrl: 'https://api-xxx.mypandora.cn/api/v1/files' });
  const storage = { disk: () => disk } as unknown as Storage;
  return { service: new FilesService(null as never, null as never, null as never, null as never, storage), disk };
}

describe('FilesService', () => {
  it('builds the public URL from the configured disk', () => {
    const { service } = serviceWithDisk();
    expect(service.publicUrl('abc.png')).toBe('https://api-xxx.mypandora.cn/api/v1/files/abc.png');
  });

  it('deletes an existing key and ignores a missing one', async () => {
    const { service, disk } = serviceWithDisk();
    await disk.put('abc.png', Buffer.from('png'), { contentType: 'image/png' });
    expect(await disk.exists('abc.png')).toBe(true);

    await service.removeKey('abc.png');
    expect(await disk.exists('abc.png')).toBe(false);
    await expect(service.removeKey('missing.png')).resolves.toBeUndefined();
  });
});