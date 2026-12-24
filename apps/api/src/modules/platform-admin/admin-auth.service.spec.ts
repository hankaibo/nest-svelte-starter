import { UnauthorizedException } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { describe, expect, it, vi } from 'vitest';
import { AdminAuthService } from './admin-auth.service.js';
import type { AdminJwtService } from './admin-jwt.service.js';
import type { PlatformAdminRepository } from './platform-admin.repository.js';

const hasher = new PasswordHasher({ logN: 10 });

describe('AdminAuthService', () => {
  it('returns a token and admin profile for valid credentials', async () => {
    const admin = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'admin@example.com',
      passwordHash: await hasher.hash('correct horse battery'),
      displayName: 'Admin',
      disabledAt: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    const repository = { findByEmail: vi.fn().mockResolvedValue(admin) };
    const jwt = { sign: vi.fn().mockResolvedValue({ accessToken: 'admin.jwt.token' }) };
    const service = new AdminAuthService(
      repository as unknown as PlatformAdminRepository,
      jwt as unknown as AdminJwtService,
      hasher,
    );

    await expect(
      service.signIn({ email: 'admin@example.com', password: 'correct horse battery' }),
    ).resolves.toEqual({
      accessToken: 'admin.jwt.token',
      user: {
        id: admin.id,
        email: admin.email,
        displayName: 'Admin',
        disabledAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    });
    expect(jwt.sign).toHaveBeenCalledWith(admin.id, admin.email);
  });

  it('rejects a wrong password with 401', async () => {
    const admin = {
      id: 'admin-1',
      email: 'admin@example.com',
      passwordHash: await hasher.hash('correct horse battery'),
      disabledAt: null,
    };
    const repository = { findByEmail: vi.fn().mockResolvedValue(admin) };
    const jwt = { sign: vi.fn() };
    const service = new AdminAuthService(
      repository as unknown as PlatformAdminRepository,
      jwt as unknown as AdminJwtService,
      hasher,
    );
    await expect(
      service.signIn({ email: 'admin@example.com', password: 'wrong password' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('rejects a disabled admin with 401', async () => {
    const admin = {
      id: 'admin-1',
      email: 'admin@example.com',
      passwordHash: await hasher.hash('correct horse battery'),
      disabledAt: new Date(),
    };
    const repository = { findByEmail: vi.fn().mockResolvedValue(admin) };
    const jwt = { sign: vi.fn() };
    const service = new AdminAuthService(
      repository as unknown as PlatformAdminRepository,
      jwt as unknown as AdminJwtService,
      hasher,
    );
    await expect(
      service.signIn({ email: 'admin@example.com', password: 'correct horse battery' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('rejects an unknown admin with 401', async () => {
    const repository = { findByEmail: vi.fn().mockResolvedValue(null) };
    const jwt = { sign: vi.fn() };
    const service = new AdminAuthService(
      repository as unknown as PlatformAdminRepository,
      jwt as unknown as AdminJwtService,
      hasher,
    );
    await expect(
      service.signIn({ email: 'missing@example.com', password: 'correct horse battery' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
