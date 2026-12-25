import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '@core/config/app-config.type.js';

const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
const APPLE_REVOKE_URL = 'https://appleid.apple.com/auth/revoke';
const APPLE_ISSUER = 'https://appleid.apple.com';
const CLIENT_SECRET_TTL_SECONDS = 300;
const APPLE_REQUEST_TIMEOUT_MS = 10_000;

/**
 * Errors from Apple's revoke endpoint that mean the token is already gone, so revocation is
 * complete. On the token-exchange endpoint `invalid_grant` has a different meaning (the
 * authorization code is expired, already used or otherwise invalid) and must not be mistaken
 * for proof that the grant was revoked.
 */
const ALREADY_REVOKED_ERRORS = new Set(['invalid_grant', 'invalid_token']);

export interface AppleClientSecretInput {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKeyPem: string;
  now?: Date;
}

const base64url = (value: string | Buffer): string => Buffer.from(value).toString('base64url');

/** Builds the short-lived ES256 `client_secret` JWT Sign in with Apple expects. */
export function buildAppleClientSecret(input: AppleClientSecretInput): string {
  const key: KeyObject = createPrivateKey(input.privateKeyPem);
  const issuedAt = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: input.keyId, typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({
      iss: input.teamId,
      iat: issuedAt,
      exp: issuedAt + CLIENT_SECRET_TTL_SECONDS,
      aud: APPLE_ISSUER,
      sub: input.clientId,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signature = sign('sha256', Buffer.from(signingInput), { key, dsaEncoding: 'ieee-p1363' });
  return `${signingInput}.${base64url(signature)}`;
}

export type AppleRevocationOutcome = 'revoked' | 'already_revoked' | 'skipped';

export type AppleRevocationRetryCredential =
  | { kind: 'authorization_code'; value: string }
  | { kind: 'refresh_token'; value: string }
  | { kind: 'access_token'; value: string };

/**
 * Apple's availability (timeout, 5xx, 429, network) must not block account deletion. The caller
 * can persist the carried credential (encrypted) and retry revocation asynchronously.
 */
export class AppleRevocationTransientError extends Error {
  constructor(
    message: string,
    readonly credential: AppleRevocationRetryCredential,
  ) {
    super(message);
    this.name = 'AppleRevocationTransientError';
  }
}

/** Non-retryable Apple error (e.g. invalid_client); deletion proceeds and the failure is logged. */
export class AppleRevocationPermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppleRevocationPermanentError';
  }
}

interface AppleFormResponse {
  status: number;
  body: Record<string, unknown>;
}

const isTransientStatus = (status: number): boolean => status === 429 || status >= 500;

/**
 * Sign in with Apple grant revocation on account deletion.
 *
 * The iOS client sends the short-lived `authorizationCode` from the Sign in with Apple sheet,
 * which we exchange for an Apple refresh token and revoke. On the revoke endpoint
 * `invalid_grant`/`invalid_token` mean the token is already gone and count as success. On the
 * exchange endpoint `invalid_grant` only means the code is invalid/expired/consumed; we cannot
 * prove the grant is gone, so it is a permanent failure that is logged (and never reported as
 * `already_revoked`). Transient failures carry the credential (an exchanged refresh token when
 * available, otherwise the authorization code) so the account can be deleted immediately and
 * revocation retried from the outbox.
 */
@Injectable()
export class AppleTokenRevoker {
  private readonly logger = new Logger(AppleTokenRevoker.name);

  constructor(private readonly configService: ConfigService<{ app: AppConfig }, true>) {}

  isConfigured(): boolean {
    const apple = this.configService.get('app.apple', { infer: true });
    return apple.revocation !== null && apple.clientIds.length > 0;
  }

  async revokeAuthorizationCode(authorizationCode: string): Promise<AppleRevocationOutcome> {
    if (!this.isConfigured()) {
      this.logger.warn(
        'Apple token revocation skipped: Sign in with Apple revocation credentials are not configured',
      );
      return 'skipped';
    }
    const { clientId, clientSecret } = this.credentials();

    const exchange = await this.formRequest(APPLE_TOKEN_URL, {
      client_id: clientId,
      client_secret: clientSecret,
      code: authorizationCode,
      grant_type: 'authorization_code',
    });
    if (!exchange.body.ok) {
      return this.handleAppleError(
        exchange,
        'token exchange',
        { kind: 'authorization_code', value: authorizationCode },
        false,
      );
    }
    const refreshToken = typeof exchange.body.refresh_token === 'string' ? exchange.body.refresh_token : null;
    const accessToken = typeof exchange.body.access_token === 'string' ? exchange.body.access_token : null;
    if (refreshToken) {
      return this.revokeToken(refreshToken, 'refresh_token', clientId, clientSecret);
    }
    if (accessToken) {
      return this.revokeToken(accessToken, 'access_token', clientId, clientSecret);
    }
    throw new AppleRevocationPermanentError(
      'Apple token exchange returned neither refresh_token nor access_token',
    );
  }

  /**
   * Retries revocation using a credential previously saved by the outbox. If a saved
   * authorization code can no longer be exchanged, Apple returns `invalid_grant`; that is a
   * permanent failure (the grant state is unknown), not proof of revocation. The outbox handler
   * logs it instead of treating the revocation as complete.
   */
  async retryRevokeCredential(credential: AppleRevocationRetryCredential): Promise<AppleRevocationOutcome> {
    if (!this.isConfigured()) return 'skipped';
    if (credential.kind === 'authorization_code') {
      return this.revokeAuthorizationCode(credential.value);
    }
    const { clientId, clientSecret } = this.credentials();
    return this.revokeToken(credential.value, credential.kind, clientId, clientSecret);
  }

  private credentials(): { clientId: string; clientSecret: string } {
    const apple = this.configService.get('app.apple', { infer: true });
    const revocation = apple.revocation!;
    const clientId = apple.clientIds[0]!;
    const clientSecret = buildAppleClientSecret({
      clientId,
      teamId: revocation.teamId,
      keyId: revocation.keyId,
      privateKeyPem: revocation.privateKeyPem,
    });
    return { clientId, clientSecret };
  }

  private async revokeToken(
    token: string,
    tokenTypeHint: 'refresh_token' | 'access_token',
    clientId: string,
    clientSecret: string,
  ): Promise<AppleRevocationOutcome> {
    const revocation = await this.formRequest(APPLE_REVOKE_URL, {
      client_id: clientId,
      client_secret: clientSecret,
      token,
      token_type_hint: tokenTypeHint,
    });
    if (revocation.body.ok) return 'revoked';
    return this.handleAppleError(
      revocation,
      'token revocation',
      { kind: tokenTypeHint, value: token },
      true,
    );
  }

  private handleAppleError(
    response: AppleFormResponse,
    stage: string,
    retryCredential: AppleRevocationRetryCredential,
    alreadyRevokedIsSuccess: boolean,
  ): AppleRevocationOutcome {
    const appleError = typeof response.body.error === 'string' ? response.body.error : null;
    if (alreadyRevokedIsSuccess && appleError && ALREADY_REVOKED_ERRORS.has(appleError)) {
      return 'already_revoked';
    }
    if (isTransientStatus(response.status) || appleError === 'server_error' || appleError === 'temporarily_unavailable') {
      throw new AppleRevocationTransientError(
        `Apple ${stage} temporarily failed (status=${response.status}, error=${appleError ?? 'unknown'})`,
        retryCredential,
      );
    }
    throw new AppleRevocationPermanentError(
      `Apple ${stage} failed (status=${response.status}, error=${appleError ?? 'unknown'})`,
    );
  }

  private async formRequest(url: string, fields: Record<string, string>): Promise<AppleFormResponse> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields),
        signal: AbortSignal.timeout(APPLE_REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'network_error';
      const credentialKind =
        url === APPLE_TOKEN_URL ? 'authorization_code' : fields.token_type_hint === 'access_token' ? 'access_token' : 'refresh_token';
      const credentialValue = url === APPLE_TOKEN_URL ? (fields.code ?? '') : (fields.token ?? '');
      throw new AppleRevocationTransientError(`Apple request failed (${reason})`, {
        kind: credentialKind,
        value: credentialValue,
      });
    }
    let body: Record<string, unknown> = {};
    try {
      const parsed = (await response.json()) as unknown;
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      // Non-JSON error pages are treated as an unknown Apple error below.
    }
    return { status: response.status, body: { ...body, ok: response.ok } };
  }
}
