import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '@core/config/app-config.type.js';

const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
const APPLE_REVOKE_URL = 'https://appleid.apple.com/auth/revoke';
const APPLE_ISSUER = 'https://appleid.apple.com';
const CLIENT_SECRET_TTL_SECONDS = 300;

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

export type AppleRevocationOutcome = 'revoked' | 'skipped';

/**
 * Best-effort Sign in with Apple grant revocation on account deletion.
 *
 * Apple only lets a server revoke a grant it can authenticate as: the iOS client sends the
 * short-lived `authorizationCode` from the Sign in with Apple sheet, which we exchange for an
 * Apple refresh token and revoke immediately. When `APPLE_TEAM_ID`/`APPLE_KEY_ID`/
 * `APPLE_PRIVATE_KEY` are not configured the step is skipped (local + test default).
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
    const apple = this.configService.get('app.apple', { infer: true });
    const revocation = apple.revocation!;
    const clientId = apple.clientIds[0]!;
    const clientSecret = buildAppleClientSecret({
      clientId,
      teamId: revocation.teamId,
      keyId: revocation.keyId,
      privateKeyPem: revocation.privateKeyPem,
    });

    const grant = await this.postForm(APPLE_TOKEN_URL, {
      client_id: clientId,
      client_secret: clientSecret,
      code: authorizationCode,
      grant_type: 'authorization_code',
    });
    const refreshToken = typeof grant.refresh_token === 'string' ? grant.refresh_token : null;
    const accessToken = typeof grant.access_token === 'string' ? grant.access_token : null;
    const token = refreshToken ?? accessToken;
    if (!token) {
      throw new Error('Apple token exchange returned neither refresh_token nor access_token');
    }

    const revoked = await fetch(APPLE_REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        token,
        token_type_hint: refreshToken ? 'refresh_token' : 'access_token',
      }),
    });
    if (!revoked.ok) {
      throw new Error(`Apple token revocation failed with status ${revoked.status}`);
    }
    return 'revoked';
  }

  private async postForm(url: string, fields: Record<string, string>): Promise<Record<string, unknown>> {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    });
    if (!response.ok) {
      throw new Error(`Apple token exchange failed with status ${response.status}`);
    }
    const body = (await response.json()) as unknown;
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  }
}
