import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AppleRevocationRetryHandler } from './apple-revocation-retry.handler.js';
import {
  AppleRevocationPermanentError,
  AppleRevocationTransientError,
  type AppleTokenRevoker,
} from './apple-token.revoker.js';
import type { AiKeyCipher } from '@modules/ai/ai-key-cipher.js';
import type { OutboxHandlerContext } from '@nestjs/outbox';

const payload = {
  credentialKind: 'authorization_code' as const,
  credentialCiphertext: 'encrypted',
};
const context = { message: { id: 'message-1' }, attempt: 1 } as unknown as OutboxHandlerContext;

const handlerWith = (retry: ReturnType<typeof vi.fn>) =>
  new AppleRevocationRetryHandler(
    { retryRevokeCredential: retry } as unknown as AppleTokenRevoker,
    { decrypt: vi.fn(() => 'secret-credential') } as unknown as AiKeyCipher,
  );

describe('AppleRevocationRetryHandler', () => {
  it('logs a permanent exchange failure instead of retrying it or reporting success', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const retry = vi
      .fn()
      .mockRejectedValue(
        new AppleRevocationPermanentError('Apple token exchange failed (status=400, error=invalid_grant)'),
      );
    try {
      await expect(handlerWith(retry).onRetry(payload, context)).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('permanently failed'));
      expect(errorSpy.mock.calls[0]?.[0]).not.toContain('secret-credential');
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('propagates transient failures so the outbox can retry them', async () => {
    const retry = vi.fn().mockRejectedValue(
      new AppleRevocationTransientError('temporary', {
        kind: 'authorization_code',
        value: 'secret-credential',
      }),
    );
    await expect(handlerWith(retry).onRetry(payload, context)).rejects.toBeInstanceOf(
      AppleRevocationTransientError,
    );
  });
});
