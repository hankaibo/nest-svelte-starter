import { AuthenticationRegistry } from '@nestjs/authentication';
import { describe, expect, it, vi } from 'vitest';
import type { SessionUser } from './tenant-auth.types.js';
import { TenantJwtProvider } from './tenant-jwt.provider.js';
import type { UsersRepository } from '@modules/users/users.repository.js';

const user: SessionUser = {
  id: '11111111-1111-4111-8111-111111111111',
  displayName: 'Owner',
  avatarKey: null,
  avatarUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const registry = { registerProvider: vi.fn() } as unknown as AuthenticationRegistry;

describe('TenantJwtProvider', () => {
  it('registers with order 0', () => {
    new TenantJwtProvider({ findSessionUser: vi.fn() } as unknown as UsersRepository, registry);
    expect(registry.registerProvider).toHaveBeenCalledWith(expect.any(Object), { order: 0 });
  });

  it('resolves the active identity from sub and ignores any tenant claims', async () => {
    const repository = { findSessionUser: vi.fn().mockResolvedValue(user) };
    const provider = new TenantJwtProvider(repository as unknown as UsersRepository, registry);
    await expect(
      (provider as unknown as { validate: (claims: Record<string, unknown>) => Promise<SessionUser | null> }).validate({
        sub: user.id,
        tenantId: 'different-tenant',
        role: 'owner',
      }),
    ).resolves.toEqual(user);
    expect(repository.findSessionUser).toHaveBeenCalledWith(user.id);
  });

  it('returns null when the user is disabled or missing', async () => {
    const repository = { findSessionUser: vi.fn().mockResolvedValue(null) };
    const provider = new TenantJwtProvider(repository as unknown as UsersRepository, registry);
    await expect(
      (provider as unknown as { validate: (claims: Record<string, unknown>) => Promise<SessionUser | null> }).validate({
        sub: user.id,
      }),
    ).resolves.toBeNull();
  });

  it('returns null when sub is missing', async () => {
    const repository = { findSessionUser: vi.fn().mockResolvedValue(user) };
    const provider = new TenantJwtProvider(repository as unknown as UsersRepository, registry);
    await expect(
      (provider as unknown as { validate: (claims: Record<string, unknown>) => Promise<SessionUser | null> }).validate({}),
    ).resolves.toBeNull();
    expect(repository.findSessionUser).not.toHaveBeenCalled();
  });
});