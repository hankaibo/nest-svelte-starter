import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, type OutboxHandlerContext } from '@nestjs/outbox';
import { FILE_DELETED_TOPIC, FilesService, type FileDeletedPayload } from './files.service.js';

/**
 * Removes the stored object after a file is soft-deleted. Runs via the outbox so a storage
 * hiccup retries without delaying the quota release / HTTP 204.
 */
@Injectable()
export class FileDeletedHandler {
  private readonly logger = new Logger(FileDeletedHandler.name);

  constructor(private readonly filesService: FilesService) {}

  @OnOutboxMessage(FILE_DELETED_TOPIC, { consumer: 'files-object-cleanup' })
  async onFileDeleted(payload: FileDeletedPayload, context: OutboxHandlerContext): Promise<void> {
    await this.filesService.removeKey(payload.key);
    this.logger.log(
      `file.deleted handled (message=${context.message.id}, attempt=${context.attempt}): file=${payload.fileId} key=${payload.key}`,
    );
  }
}