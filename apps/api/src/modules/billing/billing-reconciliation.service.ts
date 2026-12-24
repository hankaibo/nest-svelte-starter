import { Inject, Injectable, Logger } from '@nestjs/common';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { Cron } from '@nestjs/schedule';
import { AppleServerApiClient } from './apple-server-api.client.js';
import { BillingRepository } from './billing.repository.js';
import { BillingService } from './billing.service.js';

const RECONCILE_BATCH_SIZE = 200;

export interface ReconciliationSummary {
  expiredLocallyAdjusted: number;
  serverApiConfigured: boolean;
  serverApiScanned: number;
  serverApiUpdated: number;
}

/**
 * Hourly reconciliation safety net for Apple subscriptions.
 * 1. Local deadline sweep: downgrades `apple_iap` tenants whose subscriptions stopped
 *    granting paid access locally even if a webhook was missed.
 * 2. App Store Server API poll (when `APPLE_ASC_*` credentials are configured): refreshes
 *    authoritative statuses (including billing_retry / grace_period / refunds) and
 *    re-verifies transaction JWS signatures before merging.
 */
@Injectable()
export class BillingReconciliationService {
  private readonly logger = new Logger(BillingReconciliationService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly billing: BillingService,
    private readonly repository: BillingRepository,
    private readonly serverApi: AppleServerApiClient,
  ) {}

  @Cron('17 * * * *', { name: 'apple-subscription-reconciliation', waitForCompletion: true })
  async scheduledReconcile(): Promise<void> {
    if (!this.billing.config.enabled || !this.billing.config.reconciliationEnabled) return;
    try {
      const summary = await this.reconcileNow();
      if (summary.expiredLocallyAdjusted > 0 || summary.serverApiUpdated > 0) {
        this.logger.log(`Apple 订阅对账完成：${JSON.stringify(summary)}`);
      }
    } catch (error) {
      this.logger.error(
        `Apple 订阅定时对账失败：${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
    }
  }

  async reconcileNow(limit = RECONCILE_BATCH_SIZE): Promise<ReconciliationSummary> {
    this.billing.assertEnabled();
    const expiredLocallyAdjusted = await this.billing.sweepLocalExpirations(limit);
    const serverApiConfigured = this.serverApi.isConfigured();
    let serverApiScanned = 0;
    let serverApiUpdated = 0;

    if (serverApiConfigured) {
      const candidates = await this.repository.listSubscriptionsForReconcile(this.db, limit);
      for (const candidate of candidates) {
        try {
          serverApiScanned += 1;
          const authoritative = await this.serverApi.getSubscriptionStatusSafe(
            candidate.originalTransactionId,
          );
          if (authoritative?.status) {
            const updated = await this.billing.applyAuthoritativeReconcile(
              candidate.originalTransactionId,
              authoritative,
            );
            if (updated) serverApiUpdated += 1;
          }
        } catch (error) {
          this.logger.warn(
            `对账单笔订阅失败 originalTransactionId=${candidate.originalTransactionId}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        } finally {
          // Rotate lastVerifiedAt even on per-item failure so a bad chain never starves others.
          await this.billing.markReconcileChecked(candidate.originalTransactionId).catch(() => undefined);
        }
      }
    }

    return {
      expiredLocallyAdjusted,
      serverApiConfigured,
      serverApiScanned,
      serverApiUpdated,
    };
  }
}
