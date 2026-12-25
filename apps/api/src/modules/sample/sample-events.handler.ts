import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, type OutboxHandlerContext } from '@nestjs/outbox';
import { SAMPLE_CREATED_TOPIC, type SampleCreatedPayload } from './sample.service.js';

/** Stable consumer name keeps inbox deduplication intact across deploys. */
@Injectable()
export class SampleEventsHandler {
  private readonly logger = new Logger(SampleEventsHandler.name);

  @OnOutboxMessage(SAMPLE_CREATED_TOPIC, { consumer: 'sample-audit-log' })
  onSampleCreated(payload: SampleCreatedPayload, context: OutboxHandlerContext): void {
    // Do not log user-provided title/content: structured ids are enough for tracing.
    this.logger.log(
      `sample.created handled (message=${context.message.id}, attempt=${context.attempt}): item=${payload.sampleItemId} tenant=${payload.tenantId}`,
    );
  }
}
