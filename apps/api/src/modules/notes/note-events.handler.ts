import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, type OutboxHandlerContext } from '@nestjs/outbox';
import { NOTE_CREATED_TOPIC, type NoteCreatedPayload } from './notes.service.js';

/**
 * In-process outbox consumer. Inbox deduplication (the default) means a message is
 * handled once per consumer even when the API crashes mid-delivery and retries.
 * Swap this for `@nestjs/mail` / a webhook call and the delivery guarantees stay.
 */
@Injectable()
export class NoteEventsHandler {
  private readonly logger = new Logger(NoteEventsHandler.name);

  @OnOutboxMessage(NOTE_CREATED_TOPIC, { consumer: 'notes-audit-log' })
  onNoteCreated(payload: NoteCreatedPayload, context: OutboxHandlerContext): void {
    this.logger.log(
      `note.created handled (message=${context.message.id}, attempt=${context.attempt}): note=${payload.noteId} title="${payload.title}"`,
    );
  }
}
