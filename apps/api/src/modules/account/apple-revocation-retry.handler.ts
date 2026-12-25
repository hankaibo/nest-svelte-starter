import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, type OutboxHandlerContext } from '@nestjs/outbox';
import { AiKeyCipher } from '@modules/ai/ai-key-cipher.js';
import {
  APPLE_REVOCATION_RETRY_TOPIC,
  type AppleRevocationRetryPayload,
} from './account.service.js';
import { AppleTokenRevoker } from './apple-token.revoker.js';

/**
 * Retries Apple grant revocation after the account row is already gone. The credential is
 * encrypted in the outbox payload; an expired authorization code yields `invalid_grant`, which
 * counts as already revoked. Never logs the credential.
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
    const outcome = await this.revoker.retryRevokeCredential({
      kind: payload.credentialKind,
      value,
    });
    this.logger.log(
      `apple.revocation.retry handled (message=${context.message.id}, attempt=${context.attempt}): kind=${payload.credentialKind} outcome=${outcome}`,
    );
  }
}
