import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  AppleRevocationPermanentError,
  AppleRevocationTransientError,
  AppleTokenRevoker,
  buildAppleClientSecret,
} from './apple-token.revoker.js';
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

  const configured = () =>
    new AppleTokenRevoker(
      configWith({ teamId: 'TEAM123456', keyId: 'KEY1234567', privateKeyPem: PRIVATE_PEM }),
    );

  it('does not treat invalid_grant from token exchange as already revoked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'invalid_grant' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    try {
      // An expired/consumed authorization code only proves the code is unusable; the grant may
      // still exist, so this must be a permanent failure rather than a silent success.
      await expect(configured().revokeAuthorizationCode('expired-code')).rejects.toBeInstanceOf(
        AppleRevocationPermanentError,
      );
      await expect(
        configured().retryRevokeCredential({ kind: 'authorization_code', value: 'expired-code' }),
      ).rejects.toBeInstanceOf(AppleRevocationPermanentError);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('treats invalid_grant/invalid_token from the revoke endpoint as already revoked', async () => {
    for (const appleError of ['invalid_grant', 'invalid_token']) {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(
            new Response(JSON.stringify({ refresh_token: 'apple-refresh' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
          .mockResolvedValueOnce(
            new Response(JSON.stringify({ error: appleError }), {
              status: 400,
              headers: { 'Content-Type': 'application/json' },
            }),
          ),
      );
      try {
        await expect(configured().revokeAuthorizationCode('code')).resolves.toBe('already_revoked');
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });

  it('carries the authorization code on transient exchange failures without leaking bodies', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('secret-detail', { status: 503 })));
    try {
      const error = await configured()
        .revokeAuthorizationCode('bad-code')
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AppleRevocationTransientError);
      expect((error as AppleRevocationTransientError).credential).toEqual({
        kind: 'authorization_code',
        value: 'bad-code',
      });
      expect((error as Error).message).not.toContain('secret-detail');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('carries the exchanged refresh token on transient revocation failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ refresh_token: 'apple-refresh' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: 'server_error' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
    );
    try {
      const error = await configured()
        .revokeAuthorizationCode('code')
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AppleRevocationTransientError);
      expect((error as AppleRevocationTransientError).credential).toEqual({
        kind: 'refresh_token',
        value: 'apple-refresh',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('treats network failures as transient and non-retryable 4xx as permanent', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    try {
      const error = await configured()
        .revokeAuthorizationCode('code')
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AppleRevocationTransientError);
      expect((error as AppleRevocationTransientError).credential).toEqual({
        kind: 'authorization_code',
        value: 'code',
      });
    } finally {
      vi.unstubAllGlobals();
    }

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'invalid_client' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    try {
      await expect(configured().revokeAuthorizationCode('code')).rejects.toBeInstanceOf(
        AppleRevocationPermanentError,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('retries a saved refresh token directly and treats invalid_token as already revoked', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'invalid_token' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);
    try {
      await expect(
        configured().retryRevokeCredential({ kind: 'refresh_token', value: 'apple-refresh' }),
      ).resolves.toBe('already_revoked');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://appleid.apple.com/auth/revoke');
      expect(new URLSearchParams(init.body as URLSearchParams).get('token')).toBe('apple-refresh');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
