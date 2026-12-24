import { AuthenticationRegistry } from '@nestjs/authentication';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from './tenant-auth.types.js';
import { TenantJwtProvider } from './tenant-jwt.provider.js';
import type { UsersRepository } from '@modules/users/users.repository.js';

const user: AuthUser = {
  id: '11111111-1111-4111-8111-111111111111',
  displayName: 'Owner',
  tenantId: '22222222-2222-4222-8222-222222222222',
  role: 'owner',
  avatarKey: null,
  avatarUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const registry = { registerProvider: vi.fn() } as unknown as AuthenticationRegistry;

describe('TenantJwtProvider', () => {
  it('registers with order 0', () => {
    new TenantJwtProvider({ findAuthUser: vi.fn() } as unknown as UsersRepository, registry);
    expect(registry.registerProvider).toHaveBeenCalledWith(expect.any(Object), { order: 0 });
  });

  it('returns the active AuthUser with tenantId and role from claims', async () => {
    const repository = { findAuthUser: vi.fn().mockResolvedValue(user) };
    const provider = new TenantJwtProvider(repository as unknown as UsersRepository, registry);
    await expect(
      (provider as unknown as { validate: (claims: Record<string, unknown>) => Promise<AuthUser | null> }).validate({
        sub: user.id,
        tenantId: user.tenantId,
        role: user.role,
      }),
    ).resolves.toEqual(user);
    expect(repository.findAuthUser).toHaveBeenCalledWith(user.id);
  });

  it('returns null when the user is disabled or has no active membership', async () => {
    const repository = { findAuthUser: vi.fn().mockResolvedValue(null) };
    const provider = new TenantJwtProvider(repository as unknown as UsersRepository, registry);
    await expect(
      (provider as unknown as { validate: (claims: Record<string, unknown>) => Promise<AuthUser | null> }).validate({
        sub: user.id,
        tenantId: user.tenantId,
        role: user.role,
      }),
    ).resolves.toBeNull();
  });

  it('returns null when claims do not match the active membership', async () => {
    const repository = { findAuthUser: vi.fn().mockResolvedValue(user) };
    const provider = new TenantJwtProvider(repository as unknown as UsersRepository, registry);
    const validate = (provider as unknown as { validate: (claims: Record<string, unknown>) => Promise<AuthUser | null> })
      .validate.bind(provider);
    await expect(validate({ sub: user.id, tenantId: 'different-tenant', role: 'owner' })).resolves.toBeNull();
    await expect(validate({ sub: user.id, tenantId: user.tenantId, role: 'member' })).resolves.toBeNull();
  });
});
