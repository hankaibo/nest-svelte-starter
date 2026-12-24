import { createVerify, generateKeyPairSync } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import type { AppConfig } from '@core/config/app-config.type.js';
import {
  createAppleTestChain,
  makeTransactionPayload,
  type AppleTestChain,
} from '../../../test/helpers/apple-test-jws.js';
import { AppleJwsVerifier } from './apple-jws.verifier.js';
import { AppleServerApiClient } from './apple-server-api.client.js';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

const makeServices = (
  environment: 'production' | 'sandbox',
  expectedEnv: 'production' | 'sandbox' | null = null,
) => {
  let billing!: AppConfig['billing'];
  const configService = {
    get: (key: string) => (key === 'app.billing' ? billing : undefined),
  } as unknown as ConfigService<{ app: AppConfig }, true>;
  const verifier = new AppleJwsVerifier(configService);
  billing = {
    enabled: true,
    strict: false,
    bundleId: 'cn.mypandora.danna.test',
    appAppleId: null,
    expectedEnvironment: expectedEnv,
    rootPem: null,
    productPlanMap: {},
    reconciliationEnabled: true,
    api: { issuerId: 'issuer-uuid', keyId: 'ASCKEY1', privateKeyPem, environment },
  };
  return { verifier, client: new AppleServerApiClient(configService, verifier) };
};

describe('AppleServerApiClient', () => {
  let chain: AppleTestChain;

  beforeAll(() => {
    chain = createAppleTestChain();
  });
  afterAll(() => {
    chain.cleanup();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds ES256 JWT client tokens with App Store Connect audience and bid', () => {
    const { client } = makeServices('sandbox');
    const jwt = client.buildClientJwt();
    const [headerSeg, payloadSeg, signatureSeg] = jwt.split('.');
    const header = JSON.parse(Buffer.from(headerSeg!, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(payloadSeg!, 'base64url').toString('utf8'));
    expect(header).toMatchObject({ alg: 'ES256', kid: 'ASCKEY1', typ: 'JWT' });
    expect(payload).toMatchObject({
      iss: 'issuer-uuid',
      aud: 'appstoreconnect-v1',
      bid: 'cn.mypandora.danna.test',
    });
    expect(payload.exp - payload.iat).toBe(300);

    const verifier = createVerify('SHA256');
    verifier.update(`${headerSeg}.${payloadSeg}`);
    expect(
      verifier.verify(
        { key: publicKeyPem, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signatureSeg!, 'base64url'),
      ),
    ).toBe(true);
  });

  it('fetches subscription statuses, verifies JWS and falls back sandbox -> prod host on 404', async () => {
    const originalTxId = '300000012345';
    const txJws = chain.signJws(makeTransactionPayload({ originalTransactionId: originalTxId }));
    const renewalJws = chain.signJws({ autoRenewStatus: 0, gracePeriodExpiresDate: Date.now() + 86_400_000 });
    const urls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.includes('api.storekit-sandbox')) return new Response('{}', { status: 404 });
        return new Response(
          JSON.stringify({
            data: [
              {
                lastTransactions: [
                  { status: 4, signedTransactionInfo: txJws, signedRenewalInfo: renewalJws },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );

    const { client } = makeServices('sandbox', null);
    const result = await client.getSubscriptionStatus(originalTxId);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain('api.storekit-sandbox');
    expect(urls[1]).toContain('api.storekit.itunes.apple.com');
    expect(result?.status).toBe('grace_period');
    expect(result?.transaction.originalTransactionId).toBe(originalTxId);
    expect(result?.autoRenewStatus).toBe(false);
    expect(result?.gracePeriodExpiresAt).not.toBeNull();
  });

  it('returns null when Server API credentials are absent and throws 503 on HTTP errors when configured', async () => {
    const configService = {
      get: () => ({ enabled: true, api: null }) as AppConfig['billing'],
    } as unknown as ConfigService<{ app: AppConfig }, true>;
    const verifier = new AppleJwsVerifier(configService);
    const unconfigured = new AppleServerApiClient(configService, verifier);
    expect(unconfigured.isConfigured()).toBe(false);
    await expect(unconfigured.getSubscriptionStatus('123')).resolves.toBeNull();

    const { client } = makeServices('sandbox', 'sandbox');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('forbidden', { status: 403 })),
    );
    await expect(client.getSubscriptionStatus('123')).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({ code: 'APPLE_API_UNAVAILABLE' }),
    });
    await expect(client.getSubscriptionStatusSafe('123')).resolves.toBeNull();
  });
});
