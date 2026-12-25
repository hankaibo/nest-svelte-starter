import { ConfigService } from '@nestjs/config';
import { JwtSigner } from '@nestjs/authentication';
import { describe, expect, it } from 'vitest';
import { AdminJwtService } from './admin-jwt.service.js';

const ADMIN_SECRET = 'admin-secret-that-is-longer-than-32-bytes!!!';
const TENANT_SECRET = 'tenant-secret-that-is-longer-than-32-bytes!!';

const service = () =>
  new AdminJwtService(
    new ConfigService({
      app: { admin: { jwtSecret: ADMIN_SECRET, jwtTtl: '2h' } },
    }) as never,
  );

describe('AdminJwtService', () => {
  it('signs with the admin secret and verifies the admin scope', async () => {
    const { accessToken } = await service().sign(
      '11111111-1111-4111-8111-111111111111',
      'admin@example.com',
      3,
    );
    await expect(service().verify(accessToken)).resolves.toEqual({
      id: '11111111-1111-4111-8111-111111111111',
      email: 'admin@example.com',
      tokenVersion: 3,
    });
  });

  it('rejects tenant tokens signed with AUTH_JWT_SECRET', async () => {
    const tenantToken = new JwtSigner({
      key: TENANT_SECRET,
      issuer: 'nest-svelte-starter',
      audience: 'ios',
      ttl: '30m',
    }).sign({ sub: 'user-1', tenantId: 'tenant-1', role: 'owner' });
    await expect(service().verify(tenantToken)).rejects.toThrow();
  });

  it('rejects expired tokens', async () => {
    const expired = new JwtSigner({
      key: ADMIN_SECRET,
      issuer: 'saas-admin',
      audience: 'admin-api',
      ttl: '1s',
      now: () => Date.now() - 60_000,
    }).sign({ sub: 'admin-1', email: 'admin@example.com', scope: 'admin', tv: 1 });
    await expect(service().verify(expired)).rejects.toThrow();
  });

  it('rejects wrong issuer or audience', async () => {
    const wrongIssuer = new JwtSigner({
      key: ADMIN_SECRET,
      issuer: 'other',
      audience: 'admin-api',
      ttl: '2h',
    }).sign({ sub: 'admin-1', email: 'admin@example.com', scope: 'admin', tv: 1 });
    const wrongAudience = new JwtSigner({
      key: ADMIN_SECRET,
      issuer: 'saas-admin',
      audience: 'other',
      ttl: '2h',
    }).sign({ sub: 'admin-1', email: 'admin@example.com', scope: 'admin', tv: 1 });
    await expect(service().verify(wrongIssuer)).rejects.toThrow();
    await expect(service().verify(wrongAudience)).rejects.toThrow();
  });

  it('rejects tokens without a tokenVersion claim', async () => {
    const noVersion = new JwtSigner({
      key: ADMIN_SECRET,
      issuer: 'saas-admin',
      audience: 'admin-api',
      ttl: '2h',
    }).sign({ sub: 'admin-1', email: 'admin@example.com', scope: 'admin' });
    await expect(service().verify(noVersion)).rejects.toThrow();
  });

  it('rejects tokens without the admin scope', async () => {
    const noScope = new JwtSigner({
      key: ADMIN_SECRET,
      issuer: 'saas-admin',
      audience: 'admin-api',
      ttl: '2h',
    }).sign({ sub: 'admin-1', email: 'admin@example.com' });
    await expect(service().verify(noScope)).rejects.toThrow();
  });
});
