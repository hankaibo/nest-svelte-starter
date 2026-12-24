import { Injectable, Logger } from '@nestjs/common';
import { Storage } from '@nestjs/storage';

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(private readonly storage: Storage) {}

  publicUrl(key: string): string {
    return this.storage.disk().url(key);
  }

  /** Best-effort cleanup: the database is the source of truth for references. */
  async removeKey(key: string | null | undefined): Promise<void> {
    if (!key) return;
    try {
      await this.storage.disk().delete(key);
    } catch (error) {
      this.logger.warn(`Failed to delete stored file ${key}: ${(error as Error).message}`);
    }
  }
}
