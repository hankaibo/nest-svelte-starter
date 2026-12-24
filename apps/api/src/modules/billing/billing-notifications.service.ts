import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { AppleNotificationAck, AppleNotificationInput, SubscriptionStatus } from '@starter/contracts';
import { SUBSCRIPTION_STATUS_VALUES } from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { AppleJwsVerifier } from './apple-jws.verifier.js';
import { BillingRepository } from './billing.repository.js';
import { BillingService } from './billing.service.js';
import {
  UNKNOWN_NOTIFICATION_RETRY_WINDOW_MS,
  shouldApplyIncomingState,
  statusFromNotification,
} from './subscription-state.js';

const asStatus = (value: string): SubscriptionStatus =>
  (SUBSCRIPTION_STATUS_VALUES as readonly string[]).includes(value)
    ? (value as SubscriptionStatus)
    : 'expired';

/**
 * App Store Server Notifications V2 handler.
 * - Payloads are always JWS-verified locally (`notificationUUID` is the idempotency key).
 * - First-purchase events for an unknown `originalTransactionId` return HTTP 503 within
 *   24h of `signedDate` WITHOUT writing the dedupe table, so Apple retries until the client
 *   `/sync` call (or a later retry) has created the row. Older than 24h -> ACK `unknown_acked`.
 * - Subscription update, plan recompute and `notificationUUID` insert commit atomically.
 */
@Injectable()
export class BillingNotificationsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly verifier: AppleJwsVerifier,
    private readonly repository: BillingRepository,
    private readonly billing: BillingService,
  ) {}

  async handle(input: AppleNotificationInput): Promise<AppleNotificationAck> {
    this.billing.assertEnabled();
    const n = this.verifier.verifyNotification(input.signedPayload);

    // Fast path dedupe outside transaction (rechecked under row lock below).
    if (await this.repository.notificationExists(this.db, n.notificationUuid)) {
      return { handled: true, duplicate: true };
    }

    if (n.notificationType === 'TEST' || !n.transaction) {
      return this.db.transaction(async (conn) => {
        const inserted = await this.repository.insertNotification(conn, {
          notificationUuid: n.notificationUuid,
          notificationType: n.notificationType,
          subtype: n.subtype,
          tenantId: null,
          originalTransactionId: null,
          environment: n.environment,
          result: 'applied',
          payload: n.summary,
          signedDate: n.signedDate,
        });
        return inserted ? { handled: true } : { handled: true, duplicate: true };
      });
    }

    const tx = n.transaction;
    const now = Date.now();

    return this.db.transaction(async (conn) => {
      const peek = await this.repository.findSubscriptionByOriginalTx(conn, tx.originalTransactionId);

      if (!peek) {
        if (now - n.signedDate.getTime() < UNKNOWN_NOTIFICATION_RETRY_WINDOW_MS) {
          throw new ServiceUnavailableException({
            statusCode: 503,
            message: 'Subscription not synced yet; Apple should retry this notification',
            code: 'APPLE_UNKNOWN_SUBSCRIPTION_RETRY',
          });
        }
        const inserted = await this.repository.insertNotification(conn, {
          notificationUuid: n.notificationUuid,
          notificationType: n.notificationType,
          subtype: n.subtype,
          tenantId: null,
          originalTransactionId: tx.originalTransactionId,
          environment: n.environment,
          result: 'unknown_acked',
          payload: n.summary,
          signedDate: n.signedDate,
        });
        return inserted ? { handled: true } : { handled: true, duplicate: true };
      }

      // Canonical lock order: tenants first, then apple_subscriptions (matches applySubscription).
      await this.repository.lockTenants(conn, [peek.tenantId]);
      const row = await this.repository.findSubscriptionByOriginalTx(conn, tx.originalTransactionId, true);
      if (!row) return { handled: true };

      if (await this.repository.notificationExists(conn, n.notificationUuid)) {
        return { handled: true, duplicate: true };
      }

      const mappedPlan = this.billing.config.productPlanMap[tx.productId];
      let planCode = row.plan;
      if (mappedPlan) {
        const planRow = await this.repository.findPlan(mappedPlan, conn);
        if (planRow?.active) planCode = planRow.code;
      }

      const currentStatus = asStatus(row.status);
      const nextStatus =
        statusFromNotification({
          notificationType: n.notificationType,
          subtype: n.subtype,
          revocationDate: tx.revocationDate,
          expiresAt: tx.expiresAt,
          gracePeriodExpiresAt: n.gracePeriodExpiresAt,
          currentStatus,
          now: new Date(now),
        }) ?? currentStatus;

      const fresh = shouldApplyIncomingState(
        {
          signedDate: row.signedDate,
          lastTransactionId: row.lastTransactionId,
          expiresAt: row.expiresAt,
        },
        {
          signedDate: n.signedDate,
          lastTransactionId: tx.transactionId,
          expiresAt: tx.expiresAt,
        },
      );

      await this.billing.applySubscription(conn, {
        conn,
        tenantId: row.tenantId,
        transaction: tx,
        status: nextStatus,
        planCode,
        autoRenewStatus: n.autoRenewStatus,
        gracePeriodExpiresAt: n.gracePeriodExpiresAt,
        signedDate: n.signedDate,
        allowRebind: false,
        enforceAppAccountToken: false,
        allowEqualSignedDate: false,
        actor: this.billing.systemActor,
        source: 'apple_notification',
      });

      await this.repository.insertNotification(conn, {
        notificationUuid: n.notificationUuid,
        notificationType: n.notificationType,
        subtype: n.subtype,
        tenantId: row.tenantId,
        originalTransactionId: tx.originalTransactionId,
        environment: n.environment,
        result: fresh ? 'applied' : 'ignored_stale',
        payload: n.summary,
        signedDate: n.signedDate,
      });

      return { handled: true };
    });
  }
}
