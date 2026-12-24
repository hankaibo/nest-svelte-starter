import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { buildAppleClientSecret, AppleTokenRevoker } from './apple-token.revoker.js';
import type { ConfigService } from '@nestjs/config';
import type { AppConfig } from '@core/config/app-config.type.js';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const PRIVATE_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const decodeSegment = (segment: string) => JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));

describe('buildAppleClientSecret', () => {
  it('signs an ES256 client_secret JWT with the expected Apple claims', () => {
    const now = new Date('2026-01-02T03:04:05Z');
    const token = buildAppleClientSecret({
      clientId: 'com.example.danna',
      teamId: 'TEAM123456',
      keyId: 'KEY1234567',
      privateKeyPem: PRIVATE_PEM,
      now,
    });
    const [header, payload, signature] = token.split('.');
    expect(decodeSegment(header!)).toEqual({ alg: 'ES256', kid: 'KEY1234567', typ: 'JWT' });
    const claims = decodeSegment(payload!);
    expect(claims).toEqual({
      iss: 'TEAM123456',
      iat: Math.floor(now.getTime() / 1000),
      exp: Math.floor(now.getTime() / 1000) + 300,
      aud: 'https://appleid.apple.com',
      sub: 'com.example.danna',
    });
    const valid = verify(
      'sha256',
      Buffer.from(`${header}.${payload}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature!, 'base64url'),
    );
    expect(valid).toBe(true);
  });
});

const configWith = (revocation: AppConfig['apple']['revocation']): ConfigService<{ app: AppConfig }, true> =>
  ({
    get: (key: string) => {
      if (key === 'app.apple') {
        return { clientIds: ['com.example.danna'], revocation };
      }
      return undefined;
    },
  }) as unknown as ConfigService<{ app: AppConfig }, true>;

describe('AppleTokenRevoker', () => {
  it('skips without calling Apple when revocation credentials are not configured', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const revoker = new AppleTokenRevoker(configWith(null));
      expect(revoker.isConfigured()).toBe(false);
      await expect(revoker.revokeAuthorizationCode('code-1')).resolves.toBe('skipped');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('exchanges the authorization code and revokes the resulting refresh token', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ refresh_token: 'apple-refresh', access_token: 'apple-access' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const revoker = new AppleTokenRevoker(
        configWith({ teamId: 'TEAM123456', keyId: 'KEY1234567', privateKeyPem: PRIVATE_PEM }),
      );
      await expect(revoker.revokeAuthorizationCode('the-code')).resolves.toBe('revoked');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      const [tokenUrl, tokenInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(tokenUrl).toBe('https://appleid.apple.com/auth/token');
      const tokenBody = new URLSearchParams(tokenInit.body as URLSearchParams);
      expect(tokenBody.get('grant_type')).toBe('authorization_code');
      expect(tokenBody.get('code')).toBe('the-code');
      expect(tokenBody.get('client_id')).toBe('com.example.danna');
      expect(tokenBody.get('client_secret')?.split('.')).toHaveLength(3);

      const [revokeUrl, revokeInit] = fetchSpy.mock.calls[1] as [string, RequestInit];
      expect(revokeUrl).toBe('https://appleid.apple.com/auth/revoke');
      const revokeBody = new URLSearchParams(revokeInit.body as URLSearchParams);
      expect(revokeBody.get('token')).toBe('apple-refresh');
      expect(revokeBody.get('token_type_hint')).toBe('refresh_token');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('throws without leaking Apple response bodies when the exchange fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('secret-detail', { status: 400 })));
    try {
      const revoker = new AppleTokenRevoker(
        configWith({ teamId: 'TEAM123456', keyId: 'KEY1234567', privateKeyPem: PRIVATE_PEM }),
      );
      await expect(revoker.revokeAuthorizationCode('bad-code')).rejects.toThrow(
        'Apple token exchange failed with status 400',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
