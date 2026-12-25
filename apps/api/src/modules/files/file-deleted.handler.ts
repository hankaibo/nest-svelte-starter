import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, type OutboxHandlerContext } from '@nestjs/outbox';
import {
  USER_OBJECTS_DELETED_TOPIC,
  type UserObjectsDeletedPayload,
} from '@modules/account/account.service.js';
import {
  FILE_DELETED_TOPIC,
  FILE_UPLOAD_EXPIRED_TOPIC,
  FilesService,
  type FileDeletedPayload,
  type FileUploadExpiredPayload,
} from './files.service.js';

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

  @OnOutboxMessage(FILE_UPLOAD_EXPIRED_TOPIC, { consumer: 'files-upload-cleanup' })
  async onUploadExpired(payload: FileUploadExpiredPayload, context: OutboxHandlerContext): Promise<void> {
    await this.filesService.removeKeys([payload.key, payload.finalKey]);
    this.logger.log(
      `file.upload_expired handled (message=${context.message.id}, attempt=${context.attempt}): intent=${payload.intentId} key=${payload.key}`,
    );
  }

  @OnOutboxMessage(USER_OBJECTS_DELETED_TOPIC, { consumer: 'users-objects-cleanup' })
  async onUserObjectsDeleted(
    payload: UserObjectsDeletedPayload,
    context: OutboxHandlerContext,
  ): Promise<void> {
    for (const key of payload.keys) {
      await this.filesService.removeKey(key);
    }
    this.logger.log(
      `user.objects.deleted handled (message=${context.message.id}, attempt=${context.attempt}): user=${payload.userId} objects=${payload.keys.length}`,
    );
  }
}
