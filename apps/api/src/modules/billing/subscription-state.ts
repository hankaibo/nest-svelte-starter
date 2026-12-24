import type { SubscriptionStatus } from '@starter/contracts';

export const UNKNOWN_NOTIFICATION_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Apple App Store Server API `status` field values. */
export const APPLE_API_STATUS_MAP: Readonly<Record<number, SubscriptionStatus>> = {
  1: 'active',
  2: 'expired',
  3: 'billing_retry',
  4: 'grace_period',
  5: 'revoked',
};

export interface DeadlineFields {
  status: string;
  expiresAt: Date | null;
  gracePeriodExpiresAt: Date | null;
}

/**
 * Whether a subscription row currently grants paid access. Judged against wall-clock
 * deadlines so an expired snapshot stops granting access even before the next callback.
 * `billing_retry` without an active grace period does NOT grant paid access (降级可读可删不可新增).
 */
export function grantsAccess(row: DeadlineFields, now: Date = new Date()): boolean {
  if (row.status !== 'active' && row.status !== 'grace_period') return false;
  const deadline =
    row.status === 'grace_period' ? (row.gracePeriodExpiresAt ?? row.expiresAt) : row.expiresAt;
  return deadline === null ? true : deadline.getTime() > now.getTime();
}

export function statusFromTransaction(input: {
  expiresAt: Date | null;
  revocationDate: Date | null;
  now?: Date;
}): SubscriptionStatus {
  if (input.revocationDate) return 'revoked';
  const now = input.now ?? new Date();
  if (input.expiresAt && input.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'active';
}

/**
 * Maps App Store Server Notifications V2 (`notificationType` + `subtype`) to internal status.
 * Returns `null` for neutral notifications that keep the current lifecycle status while
 * refreshing fields like `autoRenewStatus` / productId.
 */
export function statusFromNotification(input: {
  notificationType: string;
  subtype?: string | null;
  revocationDate?: Date | null;
  expiresAt: Date | null;
  gracePeriodExpiresAt: Date | null;
  currentStatus: SubscriptionStatus;
  now?: Date;
}): SubscriptionStatus | null {
  if (input.revocationDate) return 'revoked';
  const now = input.now ?? new Date();
  const expiredByClock = input.expiresAt !== null && input.expiresAt.getTime() <= now.getTime();

  switch (input.notificationType) {
    case 'SUBSCRIBED':
    case 'DID_RENEW':
    case 'RESUBSCRIBE':
      return expiredByClock ? 'expired' : 'active';
    case 'EXPIRED':
    case 'GRACE_PERIOD_EXPIRED':
      return 'expired';
    case 'REFUND':
    case 'REVOKE':
      return 'revoked';
    case 'DID_FAIL_TO_RENEW':
      return input.subtype === 'GRACE_PERIOD' ||
        (input.gracePeriodExpiresAt !== null && input.gracePeriodExpiresAt.getTime() > now.getTime())
        ? 'grace_period'
        : 'billing_retry';
    default:
      // Neutral renewal / price notifications keep status unless local clock already expired it.
      if (input.currentStatus === 'active' && expiredByClock) return 'expired';
      return null;
  }
}

/**
 * Freshness guard based on Apple's signed version timestamp. Older or equal `signedDate`
 * payloads are treated as stale duplicates and must never roll back subscription state
 * (out-of-order webhooks, replayed cached JWS). Falls back to lastTransactionId when timestamps missing.
 */
export function shouldApplyIncomingState(
  current: { signedDate: Date | null; lastTransactionId: string; expiresAt: Date | null },
  incoming: { signedDate: Date | null; lastTransactionId: string; expiresAt: Date | null },
  options: { allowEqual?: boolean } = {},
): boolean {
  if (incoming.signedDate && current.signedDate) {
    return options.allowEqual
      ? incoming.signedDate.getTime() >= current.signedDate.getTime()
      : incoming.signedDate.getTime() > current.signedDate.getTime();
  }
  if (!current.signedDate && incoming.signedDate) return true;
  if (
    current.lastTransactionId === incoming.lastTransactionId &&
    current.expiresAt &&
    incoming.expiresAt &&
    incoming.expiresAt.getTime() < current.expiresAt.getTime()
  ) {
    return false;
  }
  return true;
}
