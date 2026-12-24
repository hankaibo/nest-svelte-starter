import { UnauthorizedException } from '@nestjs/common';
import {
  AuthenticationStorage,
  InMemoryRefreshTokenStore,
  RefreshTokenError,
  TokenService,
} from '@nestjs/authentication';
import type { MembershipRow, TenantRow, UserRow } from '@core/database/schema/index.js';
import { describe, expect, it, vi } from 'vitest';
import { FilesService } from '@modules/files/files.service.js';
import type { AppleIdTokenVerifier } from './apple-id-token.verifier.js';
import type { TenantAuthRepository } from './tenant-auth.repository.js';
import { TenantAuthService } from './tenant-auth.service.js';

const user: UserRow = {
  id: '11111111-1111-4111-8111-111111111111',
  displayName: 'Owner',
  avatarKey: null,
  disabledAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};
const tenant: TenantRow = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Demo',
  slug: 'demo-abcd',
  status: 'active',
  plan: 'free',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};
const membership: MembershipRow = {
  id: '33333333-3333-4333-8333-333333333333',
  tenantId: tenant.id,
  userId: user.id,
  role: 'owner',
  status: 'active',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const filesService = {
  publicUrl: (key: string) => `https://api.test/files/${key}`,
  removeKey: vi.fn(),
} as unknown as FilesService;

const verifier = {
  verify: vi.fn().mockResolvedValue({ sub: 'apple-sub', email: 'owner@example.com' }),
} as unknown as AppleIdTokenVerifier;

describe('TenantAuthService', () => {
  it('issues a token pair with tenant claims on first Apple sign-in', async () => {
    const repository = {
      findOrCreateAppleUser: vi.fn().mockResolvedValue({ user, tenant, membership }),
    } as unknown as TenantAuthRepository;
    const tokenService = {
      issue: vi.fn().mockResolvedValue({ accessToken: 'access.jwt', refreshToken: 'refresh.opaque' }),
    } as unknown as TokenService;
    const service = new TenantAuthService(verifier, repository, tokenService, filesService);

    await expect(service.appleSignIn({ identityToken: 'apple.id.token', displayName: 'Owner' })).resolves.toEqual({
      accessToken: 'access.jwt',
      refreshToken: 'refresh.opaque',
      user: {
        id: user.id,
        displayName: 'Owner',
        tenantId: tenant.id,
        role: 'owner',
        avatarKey: null,
        avatarUrl: null,
        createdAt: user.createdAt.toISOString(),
      },
    });
    expect(repository.findOrCreateAppleUser).toHaveBeenCalledWith({
      sub: 'apple-sub',
      email: 'owner@example.com',
      displayName: 'Owner',
    });
    expect(tokenService.issue).toHaveBeenCalledWith(user.id, {
      claims: { tenantId: tenant.id, role: 'owner' },
      method: 'apple',
    });
  });

  it('rejects disabled users with 401', async () => {
    const repository = {
      findOrCreateAppleUser: vi.fn().mockResolvedValue(null),
    } as unknown as TenantAuthRepository;
    const tokenService = { issue: vi.fn() } as unknown as TokenService;
    const service = new TenantAuthService(verifier, repository, tokenService, filesService);
    await expect(service.appleSignIn({ identityToken: 'apple.id.token' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(tokenService.issue).not.toHaveBeenCalled();
  });

  it('maps refresh token errors to 401', async () => {
    const repository = {} as unknown as TenantAuthRepository;
    const tokenService = {
      refresh: vi.fn().mockRejectedValue(new RefreshTokenError('invalid')),
      revoke: vi.fn().mockResolvedValue(true),
    } as unknown as TokenService;
    const service = new TenantAuthService(verifier, repository, tokenService, filesService);
    await expect(service.refresh('opaque.token')).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.revoke('opaque.token')).resolves.toEqual({ revoked: true });
  });
});

describe('refresh token lifecycle with TokenService', () => {
  const createService = () =>
    new TokenService(
      { refreshTokens: new InMemoryRefreshTokenStore() } as unknown as AuthenticationStorage,
      {
        accessToken: {
          key: 'tenant-secret-that-is-longer-than-32-bytes!!',
          issuer: 'nest-svelte-starter',
          audience: 'ios',
          ttl: '30m',
        },
        refreshToken: { ttl: '90d', absoluteTtl: '90d' },
      },
    );

  it('rotates on refresh and revokes the whole family on reuse', async () => {
    const tokens = createService();
    const first = await tokens.issue(user.id, {
      claims: { tenantId: tenant.id, role: 'owner' },
      method: 'apple',
    });
    const second = await tokens.refresh(first.refreshToken);
    expect(second.accessToken).toBeTruthy();
    expect(second.refreshToken).not.toBe(first.refreshToken);

    await expect(tokens.refresh(first.refreshToken)).rejects.toBeInstanceOf(RefreshTokenError);
    await expect(tokens.refresh(second.refreshToken)).rejects.toBeInstanceOf(RefreshTokenError);
  });

  it('revokes the family explicitly', async () => {
    const tokens = createService();
    const pair = await tokens.issue(user.id, { claims: { tenantId: tenant.id, role: 'owner' } });
    await expect(tokens.revoke(pair.refreshToken)).resolves.toBe(true);
    await expect(tokens.refresh(pair.refreshToken)).rejects.toBeInstanceOf(RefreshTokenError);
  });
});
