import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import type { AppConfig } from '@core/config/app-config.type.js';
import {
  createAppleTestChain,
  makeNotificationJws,
  makeTransactionPayload,
  type AppleTestChain,
} from '../../../test/helpers/apple-test-jws.js';
import { AppleJwsVerifier } from './apple-jws.verifier.js';

const BUNDLE_ID = 'cn.mypandora.danna.test';
const TENANT_UUID = '11111111-2222-4333-8444-555555555555';

const makeConfig = (overrides: Partial<AppConfig['billing']> = {}): AppConfig['billing'] => ({
  enabled: true,
  strict: false,
  bundleId: BUNDLE_ID,
  appAppleId: null,
  expectedEnvironment: null,
  rootPem: null,
  productPlanMap: { 'cn.mypandora.danna.pro.monthly': 'pro' },
  reconciliationEnabled: false,
  api: null,
  ...overrides,
});

const makeVerifier = (overrides: Partial<AppConfig['billing']> = {}) => {
  const billing = makeConfig(overrides);
  const configService = {
    get: (key: string) => (key === 'app.billing' ? billing : undefined),
  } as unknown as ConfigService<{ app: AppConfig }, true>;
  return new AppleJwsVerifier(configService);
};

describe('AppleJwsVerifier (real openssl x5c chain)', () => {
  let chain: AppleTestChain;
  let otherChain: AppleTestChain;

  beforeAll(() => {
    chain = createAppleTestChain();
    otherChain = createAppleTestChain();
  });

  afterAll(() => {
    chain?.cleanup();
    otherChain?.cleanup();
  });

  it('verifies a StoreKit 2 transaction JWS and extracts fields, accepting x5c without root', () => {
    const verifier = makeVerifier({ rootPem: chain.rootPem });
    const payload = makeTransactionPayload({
      originalTransactionId: '20000001',
      transactionId: '20000002',
      productId: 'cn.mypandora.danna.pro.monthly',
      appAccountToken: TENANT_UUID.toUpperCase(),
    });
    const jws = chain.signJws(payload);
    const verified = verifier.verifyTransaction(jws);
    expect(verified.originalTransactionId).toBe('20000001');
    expect(verified.transactionId).toBe('20000002');
    expect(verified.productId).toBe('cn.mypandora.danna.pro.monthly');
    expect(verified.appAccountToken).toBe(TENANT_UUID);
    expect(verified.environment).toBe('sandbox');
    expect(verified.expiresAt!.getTime()).toBeGreaterThan(Date.now());

    // Chain omitting root cert still pins to configured root PEM via signature check.
    const noRootX5c = chain.x5c.slice(0, 2);
    const jwsNoRoot = chain.signJws(payload, { headerOverrides: { x5c: noRootX5c } });
    expect(verifier.verifyTransaction(jwsNoRoot).originalTransactionId).toBe('20000001');
  });

  it('runs in non-strict mode without root PEM (placeholder) and rejects wrong pinned root', () => {
    const payload = makeTransactionPayload();
    const jws = chain.signJws(payload);
    expect(makeVerifier({ rootPem: null }).verifyTransaction(jws).productId).toBe(payload.productId);
    expect(() => makeVerifier({ rootPem: otherChain.rootPem }).verifyTransaction(jws)).toThrow(
      expect.objectContaining({ status: 422 }),
    );
  });

  it('rejects tampered payloads, forged signatures, broken chains and non-JWS strings', () => {
    const verifier = makeVerifier({ rootPem: chain.rootPem });
    const jws = chain.signJws(makeTransactionPayload());
    const [header, , signature] = jws.split('.');

    // Tampered payload segment signed over by nobody.
    const tamperedPayload = Buffer.from(
      JSON.stringify(makeTransactionPayload({ productId: 'attacker.product' })),
    ).toString('base64url');
    expect(() => verifier.verifyTransaction(`${header}.${tamperedPayload}.${signature}`)).toThrow(
      expect.objectContaining({ status: 422 }),
    );

    // Signed by another leaf key while presenting this chain's x5c.
    const forged = chain.signJws(makeTransactionPayload(), { signingKeyPem: otherChain.leafKeyPem });
    expect(() => verifier.verifyTransaction(forged)).toThrow(expect.objectContaining({ status: 422 }));

    // Broken chain link: leaf from chain A paired with intermediate from chain B.
    const brokenChainJws = chain.signJws(makeTransactionPayload(), {
      headerOverrides: { x5c: [chain.x5c[0]!, otherChain.x5c[1]!] },
    });
    expect(() => verifier.verifyTransaction(brokenChainJws)).toThrow(
      expect.objectContaining({ status: 422 }),
    );

    // Wrong alg header.
    const wrongAlg = chain.signJws(makeTransactionPayload(), { headerOverrides: { alg: 'none' } });
    expect(() => verifier.verifyTransaction(wrongAlg)).toThrow(expect.objectContaining({ status: 422 }));

    expect(() => verifier.verifyTransaction('not-a-jws')).toThrow(expect.objectContaining({ status: 422 }));
  });

  it('enforces bundleId, appAccountToken format, appAppleId and environment policies', () => {
    const payload = makeTransactionPayload({ appAccountToken: 'not-a-uuid' });
    const verifier = makeVerifier({ rootPem: chain.rootPem });
    expect(() => verifier.verifyTransaction(chain.signJws(payload))).toThrow(
      expect.objectContaining({ status: 422 }),
    );

    const wrongBundle = chain.signJws(makeTransactionPayload({ bundleId: 'com.other.app' }));
    expect(() => verifier.verifyTransaction(wrongBundle)).toThrow(expect.objectContaining({ status: 422 }));

    const sandboxJws = chain.signJws(makeTransactionPayload({ environment: 'Sandbox' }));
    expect(() =>
      makeVerifier({ rootPem: chain.rootPem, expectedEnvironment: 'production' }).verifyTransaction(
        sandboxJws,
      ),
    ).toThrow(expect.objectContaining({ status: 422 }));

    // Apple review guideline: Sandbox purchases on production binary are allowed when APPLE_ENVIRONMENT is unset.
    expect(
      makeVerifier({ rootPem: chain.rootPem, strict: true }).verifyTransaction(sandboxJws).environment,
    ).toBe('sandbox');

    // Xcode local StoreKit testing allowed only outside strict mode.
    const xcodeJws = chain.signJws(makeTransactionPayload({ environment: 'Xcode' }));
    expect(makeVerifier({ rootPem: chain.rootPem }).verifyTransaction(xcodeJws).environment).toBe('sandbox');
    expect(() => makeVerifier({ rootPem: chain.rootPem, strict: true }).verifyTransaction(xcodeJws)).toThrow(
      expect.objectContaining({ status: 422 }),
    );

    // appAppleId check only applies to Production transactions.
    const prodWrongId = chain.signJws(
      makeTransactionPayload({ environment: 'Production', appAppleId: '111' }),
    );
    expect(() =>
      makeVerifier({ rootPem: chain.rootPem, appAppleId: '999' }).verifyTransaction(prodWrongId),
    ).toThrow(expect.objectContaining({ status: 422 }));
  });

  it('verifies ASSN V2 notifications including TEST, inner transaction and renewal info', () => {
    const verifier = makeVerifier({ rootPem: chain.rootPem });
    const testJws = makeNotificationJws(chain, {
      notificationType: 'TEST',
      omitTransaction: true,
    });
    const testNote = verifier.verifyNotification(testJws);
    expect(testNote.notificationType).toBe('TEST');
    expect(testNote.transaction).toBeNull();

    const graceUntil = Date.now() + 3 * 24 * 60 * 60 * 1000;
    const noteJws = makeNotificationJws(chain, {
      notificationType: 'DID_FAIL_TO_RENEW',
      subtype: 'GRACE_PERIOD',
      transactionPayload: makeTransactionPayload({ expiresInMs: -60_000 }),
      renewalPayload: { autoRenewStatus: 0, gracePeriodExpiresDate: graceUntil },
    });
    const note = verifier.verifyNotification(noteJws);
    expect(note.notificationType).toBe('DID_FAIL_TO_RENEW');
    expect(note.subtype).toBe('GRACE_PERIOD');
    expect(note.autoRenewStatus).toBe(false);
    expect(note.gracePeriodExpiresAt!.getTime()).toBe(graceUntil);
    expect(note.transaction!.originalTransactionId).toBeTruthy();

    // Wrong outer bundleId or missing notificationUUID are rejected.
    expect(() =>
      verifier.verifyNotification(
        makeNotificationJws(chain, { notificationType: 'DID_RENEW', bundleId: 'x' }),
      ),
    ).toThrow(expect.objectContaining({ status: 422 }));
    expect(() =>
      verifier.verifyNotification(
        chain.signJws({
          notificationType: 'DID_RENEW',
          data: { bundleId: BUNDLE_ID, environment: 'Sandbox' },
        }),
      ),
    ).toThrow(expect.objectContaining({ status: 422 }));
  });
});
