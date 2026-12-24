import { describe, expect, it } from 'vitest';
import {
  APPLE_API_STATUS_MAP,
  grantsAccess,
  shouldApplyIncomingState,
  statusFromNotification,
  statusFromTransaction,
} from './subscription-state.js';

const now = new Date('2026-12-24T12:00:00.000Z');
const future = new Date('2026-12-25T12:00:00.000Z');
const past = new Date('2026-12-23T12:00:00.000Z');

describe('subscription-state', () => {
  it('maps Apple Server API numeric status codes', () => {
    expect(APPLE_API_STATUS_MAP[1]).toBe('active');
    expect(APPLE_API_STATUS_MAP[2]).toBe('expired');
    expect(APPLE_API_STATUS_MAP[3]).toBe('billing_retry');
    expect(APPLE_API_STATUS_MAP[4]).toBe('grace_period');
    expect(APPLE_API_STATUS_MAP[5]).toBe('revoked');
    expect(APPLE_API_STATUS_MAP[99]).toBeUndefined();
  });

  it('grantsAccess follows status and deadline rather than trusting a cached status label', () => {
    expect(grantsAccess({ status: 'active', expiresAt: future, gracePeriodExpiresAt: null }, now)).toBe(true);
    expect(grantsAccess({ status: 'active', expiresAt: past, gracePeriodExpiresAt: null }, now)).toBe(false);
    expect(grantsAccess({ status: 'active', expiresAt: null, gracePeriodExpiresAt: null }, now)).toBe(true);

    // Grace period uses gracePeriodExpiresAt when present, even if base expiresAt already passed.
    expect(grantsAccess({ status: 'grace_period', expiresAt: past, gracePeriodExpiresAt: future }, now)).toBe(
      true,
    );
    expect(grantsAccess({ status: 'grace_period', expiresAt: future, gracePeriodExpiresAt: past }, now)).toBe(
      false,
    );

    expect(
      grantsAccess({ status: 'billing_retry', expiresAt: future, gracePeriodExpiresAt: null }, now),
    ).toBe(false);
    expect(grantsAccess({ status: 'expired', expiresAt: future, gracePeriodExpiresAt: null }, now)).toBe(
      false,
    );
    expect(grantsAccess({ status: 'revoked', expiresAt: future, gracePeriodExpiresAt: null }, now)).toBe(
      false,
    );
  });

  it('statusFromTransaction checks revocation and expiry', () => {
    expect(statusFromTransaction({ expiresAt: future, revocationDate: past, now })).toBe('revoked');
    expect(statusFromTransaction({ expiresAt: past, revocationDate: null, now })).toBe('expired');
    expect(statusFromTransaction({ expiresAt: future, revocationDate: null, now })).toBe('active');
    expect(statusFromTransaction({ expiresAt: now, revocationDate: null, now })).toBe('expired');
  });

  it('statusFromNotification maps lifecycle types and preserves status on neutral notifications', () => {
    const base = {
      expiresAt: future,
      gracePeriodExpiresAt: null as Date | null,
      currentStatus: 'active' as const,
      now,
    };
    expect(statusFromNotification({ ...base, notificationType: 'SUBSCRIBED' })).toBe('active');
    expect(statusFromNotification({ ...base, notificationType: 'DID_RENEW' })).toBe('active');
    expect(statusFromNotification({ ...base, notificationType: 'RESUBSCRIBE' })).toBe('active');
    expect(statusFromNotification({ ...base, notificationType: 'EXPIRED' })).toBe('expired');
    expect(statusFromNotification({ ...base, notificationType: 'GRACE_PERIOD_EXPIRED' })).toBe('expired');
    expect(statusFromNotification({ ...base, notificationType: 'REFUND' })).toBe('revoked');
    expect(statusFromNotification({ ...base, notificationType: 'REVOKE' })).toBe('revoked');
    expect(statusFromNotification({ ...base, notificationType: 'DID_RENEW', revocationDate: now })).toBe(
      'revoked',
    );

    expect(
      statusFromNotification({
        ...base,
        notificationType: 'DID_FAIL_TO_RENEW',
        subtype: 'GRACE_PERIOD',
        gracePeriodExpiresAt: future,
      }),
    ).toBe('grace_period');
    expect(
      statusFromNotification({
        ...base,
        notificationType: 'DID_FAIL_TO_RENEW',
        subtype: null,
        gracePeriodExpiresAt: future,
      }),
    ).toBe('grace_period');
    expect(statusFromNotification({ ...base, notificationType: 'DID_FAIL_TO_RENEW' })).toBe('billing_retry');

    expect(statusFromNotification({ ...base, notificationType: 'DID_CHANGE_RENEWAL_STATUS' })).toBeNull();
    expect(
      statusFromNotification({
        ...base,
        expiresAt: past,
        notificationType: 'DID_CHANGE_RENEWAL_STATUS',
      }),
    ).toBe('expired');
  });

  it('shouldApplyIncomingState blocks out-of-order and replayed payloads', () => {
    const t1 = new Date('2026-12-20T00:00:00.000Z');
    const t2 = new Date('2026-12-21T00:00:00.000Z');
    const current = { signedDate: t2, lastTransactionId: 'tx-2', expiresAt: future };
    expect(
      shouldApplyIncomingState(current, { signedDate: t1, lastTransactionId: 'tx-1', expiresAt: past }),
    ).toBe(false);
    expect(
      shouldApplyIncomingState(current, { signedDate: t2, lastTransactionId: 'tx-2', expiresAt: future }),
    ).toBe(false);
    expect(
      shouldApplyIncomingState(
        current,
        { signedDate: t2, lastTransactionId: 'tx-2', expiresAt: future },
        { allowEqual: true },
      ),
    ).toBe(true);
    expect(
      shouldApplyIncomingState(current, {
        signedDate: new Date(t2.getTime() + 1),
        lastTransactionId: 'tx-3',
        expiresAt: future,
      }),
    ).toBe(true);

    // Fallback when timestamps are missing: same transaction with shorter expiry is rejected.
    expect(
      shouldApplyIncomingState(
        { signedDate: null, lastTransactionId: 'tx-2', expiresAt: future },
        { signedDate: null, lastTransactionId: 'tx-2', expiresAt: past },
      ),
    ).toBe(false);
  });
});
