import { HttpStatus, UnauthorizedException } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { describe, expect, it, vi } from 'vitest';
import { AdminAuthService, MAX_FAILED_LOGIN_ATTEMPTS } from './admin-auth.service.js';
import type { AdminJwtService } from './admin-jwt.service.js';
import type { PlatformAdminRepository } from './platform-admin.repository.js';

const hasher = new PasswordHasher({ logN: 10 });

const makeAdmin = async (overrides: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@example.com',
  passwordHash: await hasher.hash('correct horse battery'),
  displayName: 'Admin',
  role: 'admin',
  disabledAt: null,
  failedLoginAttempts: 0,
  lockedUntil: null,
  tokenVersion: 1,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

describe('AdminAuthService', () => {
  it('returns a token and admin profile for valid credentials', async () => {
    const admin = await makeAdmin();
    const repository = {
      findByEmail: vi.fn().mockResolvedValue(admin),
      clearLoginFailures: vi.fn().mockResolvedValue(undefined),
    };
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
        role: 'admin',
        disabledAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    });
    expect(jwt.sign).toHaveBeenCalledWith(admin.id, admin.email, 1);
  });

  it('rejects a wrong password with 401 and records the failure', async () => {
    const admin = await makeAdmin({ id: '11111111-1111-4111-8111-111111111112' });
    const repository = {
      findByEmail: vi.fn().mockResolvedValue(admin),
      recordFailedLogin: vi.fn().mockResolvedValue({ lockedUntil: null }),
    };
    const jwt = { sign: vi.fn() };
    const service = new AdminAuthService(
      repository as unknown as PlatformAdminRepository,
      jwt as unknown as AdminJwtService,
      hasher,
    );
    await expect(
      service.signIn({ email: 'admin@example.com', password: 'wrong password' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(repository.recordFailedLogin).toHaveBeenCalledWith(
      admin.id,
      MAX_FAILED_LOGIN_ATTEMPTS,
      expect.any(Number),
    );
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('always answers 401 when the failure threshold locks the account (never 429)', async () => {
    const admin = await makeAdmin();
    const repository = {
      findByEmail: vi.fn().mockResolvedValue(admin),
      recordFailedLogin: vi.fn().mockResolvedValue({ lockedUntil: new Date(Date.now() + 60_000) }),
    };
    const service = new AdminAuthService(
      repository as unknown as PlatformAdminRepository,
      { sign: vi.fn() } as unknown as AdminJwtService,
      hasher,
    );
    await expect(
      service.signIn({ email: 'admin@example.com', password: 'wrong password' }),
    ).rejects.toMatchObject({ status: HttpStatus.UNAUTHORIZED });
  });

  it('allows a locked admin to sign in with the correct password and clears the failure state', async () => {
    const admin = await makeAdmin({ lockedUntil: new Date(Date.now() + 60_000), failedLoginAttempts: 4 });
    const repository = {
      findByEmail: vi.fn().mockResolvedValue(admin),
      clearLoginFailures: vi.fn().mockResolvedValue(undefined),
    };
    const jwt = { sign: vi.fn().mockResolvedValue({ accessToken: 'admin.jwt.token' }) };
    const service = new AdminAuthService(
      repository as unknown as PlatformAdminRepository,
      jwt as unknown as AdminJwtService,
      hasher,
    );
    await expect(
      service.signIn({ email: 'admin@example.com', password: 'correct horse battery' }),
    ).resolves.toMatchObject({ accessToken: 'admin.jwt.token' });
    expect(repository.clearLoginFailures).toHaveBeenCalledWith(admin.id);
    expect(jwt.sign).toHaveBeenCalledWith(admin.id, admin.email, 1);
  });

  it('rejects a disabled admin with 401', async () => {
    const admin = await makeAdmin({ disabledAt: new Date() });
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
