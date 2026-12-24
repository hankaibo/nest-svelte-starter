import { generateKeyPairSync } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtSigner, JwksClient } from '@nestjs/authentication';
import { describe, expect, it } from 'vitest';
import { AppleIdTokenVerifier } from './apple-id-token.verifier.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'apple-test-key', use: 'sig', alg: 'RS256' };
const jwksClient = new JwksClient('https://appleid.apple.com/auth/keys', {
  fetch: async () =>
    new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'content-type': 'application/json' } }),
});

const config = new ConfigService({
  app: { apple: { clientIds: ['cn.example.app'] } },
}) as never;

const sign = (overrides: Record<string, unknown> = {}, signerOptions: { now?: () => number } = {}) =>
  new JwtSigner({
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    kid: 'apple-test-key',
    issuer: 'https://appleid.apple.com',
    audience: 'cn.example.app',
    ttl: '5m',
    ...signerOptions,
  }).sign({ sub: 'apple-sub-123', email: 'user@example.com', ...overrides });

describe('AppleIdTokenVerifier', () => {
  it('verifies a valid RS256 token from Apple JWKS', async () => {
    const verifier = new AppleIdTokenVerifier(config, jwksClient);
    await expect(verifier.verify(sign())).resolves.toEqual({
      sub: 'apple-sub-123',
      email: 'user@example.com',
    });
  });

  it('rejects a wrong issuer with 401', async () => {
    const verifier = new AppleIdTokenVerifier(config, jwksClient);
    await expect(verifier.verify(sign({ iss: 'https://evil.example.com' }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects a wrong audience with 401', async () => {
    const verifier = new AppleIdTokenVerifier(config, jwksClient);
    await expect(verifier.verify(sign({ aud: 'other.app' }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects an expired token with 401', async () => {
    const verifier = new AppleIdTokenVerifier(config, jwksClient);
    await expect(
      verifier.verify(sign({}, { now: () => Date.now() - 10 * 60_000 })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a token without a subject with 401', async () => {
    const verifier = new AppleIdTokenVerifier(config, jwksClient);
    await expect(verifier.verify(sign({ sub: undefined }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
