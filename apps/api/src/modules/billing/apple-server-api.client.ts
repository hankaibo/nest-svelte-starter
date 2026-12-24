import { createSign } from 'node:crypto';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '@core/config/app-config.type.js';
import { AppleJwsVerifier, type VerifiedAppleTransaction } from './apple-jws.verifier.js';
import { APPLE_API_STATUS_MAP } from './subscription-state.js';
import type { SubscriptionStatus } from '@starter/contracts';

export interface AppleAuthoritativeSubscription {
  status: SubscriptionStatus | null;
  transaction: VerifiedAppleTransaction;
  autoRenewStatus: boolean | undefined;
  gracePeriodExpiresAt: Date | null;
  source: 'app_store_server_api';
}

const PROD_BASE_URL = 'https://api.storekit.itunes.apple.com';
const SANDBOX_BASE_URL = 'https://api.storekit-sandbox.itunes.apple.com';
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Thin client for App Store Server API (`Get All Subscription Statuses`).
 * Uses App Store Connect API credentials (`APPLE_ASC_*`, NOT Sign in with Apple keys),
 * signs ES256 client JWTs locally and verifies the JWS responses Apple returns.
 */
@Injectable()
export class AppleServerApiClient {
  private readonly logger = new Logger(AppleServerApiClient.name);

  constructor(
    private readonly configService: ConfigService<{ app: AppConfig }, true>,
    private readonly verifier: AppleJwsVerifier,
  ) {}

  private get billing() {
    return this.configService.get('app.billing', { infer: true });
  }

  isConfigured(): boolean {
    return this.billing.enabled && this.billing.api !== null;
  }

  buildClientJwt(): string {
    const api = this.billing.api;
    if (!api) throw new Error('App Store Server API credentials are not configured');
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: api.keyId, typ: 'JWT' })).toString(
      'base64url',
    );
    const payload = Buffer.from(
      JSON.stringify({
        iss: api.issuerId,
        iat: now,
        exp: now + 5 * 60,
        aud: 'appstoreconnect-v1',
        ...(this.billing.bundleId ? { bid: this.billing.bundleId } : {}),
      }),
    ).toString('base64url');
    const input = `${header}.${payload}`;
    const signature = createSign('SHA256')
      .update(input)
      .sign({ key: api.privateKeyPem, dsaEncoding: 'ieee-p1363' })
      .toString('base64url');
    return `${input}.${signature}`;
  }

  /**
   * Returns null when Server API credentials are not configured.
   * When configured, failures throw `503 APPLE_API_UNAVAILABLE` (callers may fall back to local JWS).
   */
  async getSubscriptionStatus(originalTransactionId: string): Promise<AppleAuthoritativeSubscription | null> {
    if (!this.isConfigured()) return null;
    const configuredBase = this.billing.api!.environment === 'sandbox' ? SANDBOX_BASE_URL : PROD_BASE_URL;
    let response = await this.request(configuredBase, originalTransactionId);
    // Sandbox purchases on a build configured with production API host get 404; try the sandbox host once.
    if (!response.ok && response.status === 404 && this.billing.expectedEnvironment === null) {
      const otherBase = configuredBase === PROD_BASE_URL ? SANDBOX_BASE_URL : PROD_BASE_URL;
      response = await this.request(otherBase, originalTransactionId);
    }
    if (!response.ok) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        message: `App Store Server API returned HTTP ${response.status}`,
        code: 'APPLE_API_UNAVAILABLE',
      });
    }

    const body = (await response.json().catch(() => null)) as {
      data?: Array<{
        lastTransactions?: Array<{
          status?: number;
          signedTransactionInfo?: string;
          signedRenewalInfo?: string;
        }>;
      }>;
    } | null;
    const candidates: Array<{
      statusCode: number | null;
      transaction: VerifiedAppleTransaction;
      autoRenewStatus: boolean | undefined;
      gracePeriodExpiresAt: Date | null;
    }> = [];

    for (const group of body?.data ?? []) {
      for (const last of group.lastTransactions ?? []) {
        if (typeof last.signedTransactionInfo !== 'string') continue;
        const transaction = this.verifier.verifyTransaction(last.signedTransactionInfo);
        if (transaction.originalTransactionId !== originalTransactionId) continue;
        let autoRenewStatus: boolean | undefined;
        let gracePeriodExpiresAt: Date | null = transaction.gracePeriodExpiresAt;
        if (typeof last.signedRenewalInfo === 'string' && last.signedRenewalInfo) {
          const renewal = this.verifier.verifyRenewalJws(last.signedRenewalInfo);
          autoRenewStatus = renewal.autoRenewStatus;
          gracePeriodExpiresAt = renewal.gracePeriodExpiresAt ?? gracePeriodExpiresAt;
        }
        candidates.push({
          statusCode: typeof last.status === 'number' ? last.status : null,
          transaction,
          autoRenewStatus,
          gracePeriodExpiresAt,
        });
      }
    }

    // Pick the latest active/renewed transaction deterministically (latest expiry, then latest signedDate).
    candidates.sort((a, b) => {
      const expDiff = (b.transaction.expiresAt?.getTime() ?? 0) - (a.transaction.expiresAt?.getTime() ?? 0);
      if (expDiff !== 0) return expDiff;
      return (b.transaction.signedDate?.getTime() ?? 0) - (a.transaction.signedDate?.getTime() ?? 0);
    });
    const best = candidates[0];
    if (!best) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        message: 'App Store Server API returned no matching subscription transaction',
        code: 'APPLE_API_UNAVAILABLE',
      });
    }
    const mappedStatus = best.statusCode !== null ? (APPLE_API_STATUS_MAP[best.statusCode] ?? null) : null;
    return {
      status: mappedStatus,
      transaction: best.transaction,
      autoRenewStatus: best.autoRenewStatus,
      gracePeriodExpiresAt: best.gracePeriodExpiresAt,
      source: 'app_store_server_api',
    };
  }

  async getSubscriptionStatusSafe(
    originalTransactionId: string,
  ): Promise<AppleAuthoritativeSubscription | null> {
    try {
      return await this.getSubscriptionStatus(originalTransactionId);
    } catch (error) {
      this.logger.warn(
        `App Store Server API 状态查询失败，回退到本地已验签交易 JWS：originalTransactionId=${originalTransactionId} ${error instanceof Error ? error.message : 'unknown'}`,
      );
      return null;
    }
  }

  private async request(baseUrl: string, originalTransactionId: string): Promise<Response> {
    try {
      return await fetch(`${baseUrl}/inApps/v1/subscriptions/${encodeURIComponent(originalTransactionId)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.buildClientJwt()}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        message: `App Store Server API request failed: ${error instanceof Error ? error.name : 'network error'}`,
        code: 'APPLE_API_UNAVAILABLE',
      });
    }
  }
}
