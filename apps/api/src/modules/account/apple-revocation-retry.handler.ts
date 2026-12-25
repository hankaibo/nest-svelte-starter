import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, type OutboxHandlerContext } from '@nestjs/outbox';
import { AiKeyCipher } from '@modules/ai/ai-key-cipher.js';
import {
  APPLE_REVOCATION_RETRY_TOPIC,
  type AppleRevocationRetryPayload,
} from './account.service.js';
import { AppleRevocationPermanentError, AppleTokenRevoker } from './apple-token.revoker.js';

/**
 * Retries Apple grant revocation after the account row is already gone. The credential is
 * encrypted in the outbox payload. A saved authorization code that is no longer exchangeable
 * is a permanent failure (the grant state is unknown), so it is logged as an error instead of
 * being retried to the dead-letter queue or reported as revoked. Never logs the credential.
 */
@Injectable()
export class AppleRevocationRetryHandler {
  private readonly logger = new Logger(AppleRevocationRetryHandler.name);

  constructor(
    private readonly revoker: AppleTokenRevoker,
    private readonly keyCipher: AiKeyCipher,
  ) {}

  @OnOutboxMessage(APPLE_REVOCATION_RETRY_TOPIC, { consumer: 'apple-revocation-retry' })
  async onRetry(payload: AppleRevocationRetryPayload, context: OutboxHandlerContext): Promise<void> {
    const value = this.keyCipher.decrypt(payload.credentialCiphertext);
    try {
      const outcome = await this.revoker.retryRevokeCredential({
        kind: payload.credentialKind,
        value,
      });
      this.logger.log(
        `apple.revocation.retry handled (message=${context.message.id}, attempt=${context.attempt}): kind=${payload.credentialKind} outcome=${outcome}`,
      );
    } catch (error) {
      if (error instanceof AppleRevocationPermanentError) {
        this.logger.error(
          `apple.revocation.retry permanently failed (message=${context.message.id}, kind=${payload.credentialKind}): ${error.message}`,
        );
        return;
      }
      throw error;
    }
  }
}
