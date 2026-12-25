import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AdminAuthGuard } from './admin-auth.guard.js';
import type { AdminJwtService } from './admin-jwt.service.js';
import type { PlatformAdminRepository } from './platform-admin.repository.js';

const contextWith = (authorization?: string) => {
  const request: Record<string, unknown> = { headers: authorization ? { authorization } : {} };
  return {
    request,
    context: { switchToHttp: () => ({ getRequest: () => request }) } as ExecutionContext,
  };
};

describe('AdminAuthGuard', () => {
  it('rejects a missing Authorization header with 401', async () => {
    const jwt = { verify: vi.fn() };
    const repository = { findById: vi.fn() };
    const guard = new AdminAuthGuard(jwt as unknown as AdminJwtService, repository as unknown as PlatformAdminRepository);
    await expect(guard.canActivate(contextWith().context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwt.verify).not.toHaveBeenCalled();
  });

  it('attaches the active admin when the JWT and DB record are valid', async () => {
    const admin = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'admin@example.com',
      displayName: 'Admin',
      disabledAt: null,
      tokenVersion: 1,
      createdAt: new Date(),
    };
    const jwt = {
      verify: vi.fn().mockResolvedValue({ id: admin.id, email: admin.email, tokenVersion: 1 }),
    };
    const repository = { findById: vi.fn().mockResolvedValue(admin) };
    const guard = new AdminAuthGuard(jwt as unknown as AdminJwtService, repository as unknown as PlatformAdminRepository);
    const { request, context } = contextWith('Bearer admin.jwt.token');
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.admin).toEqual(admin);
  });

  it('rejects tenant tokens with 401', async () => {
    const jwt = { verify: vi.fn().mockRejectedValue(new Error('bad audience')) };
    const repository = { findById: vi.fn() };
    const guard = new AdminAuthGuard(jwt as unknown as AdminJwtService, repository as unknown as PlatformAdminRepository);
    await expect(guard.canActivate(contextWith('Bearer tenant.jwt.token').context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(repository.findById).not.toHaveBeenCalled();
  });

  it('rejects disabled admins with 401', async () => {
    const jwt = {
      verify: vi.fn().mockResolvedValue({ id: 'admin-1', email: 'admin@example.com', tokenVersion: 1 }),
    };
    const repository = {
      findById: vi.fn().mockResolvedValue({ id: 'admin-1', disabledAt: new Date(), tokenVersion: 1 }),
    };
    const guard = new AdminAuthGuard(jwt as unknown as AdminJwtService, repository as unknown as PlatformAdminRepository);
    await expect(guard.canActivate(contextWith('Bearer admin.jwt.token').context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects tokens issued before a password reset or disable (stale tokenVersion)', async () => {
    const jwt = {
      verify: vi.fn().mockResolvedValue({ id: 'admin-1', email: 'admin@example.com', tokenVersion: 1 }),
    };
    const repository = {
      findById: vi.fn().mockResolvedValue({ id: 'admin-1', disabledAt: null, tokenVersion: 2 }),
    };
    const guard = new AdminAuthGuard(jwt as unknown as AdminJwtService, repository as unknown as PlatformAdminRepository);
    await expect(guard.canActivate(contextWith('Bearer admin.jwt.token').context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
