import { ForbiddenException, NotFoundException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { DrizzleDb } from '@core/database/database.js';
import type { AuthUser } from '@modules/tenant-auth/tenant-auth.types.js';
import { TenantGuard } from './tenant.guard.js';

const TENANT_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '11111111-1111-4111-8111-111111111111';

const sessionUser: AuthUser = {
  id: USER_ID,
  displayName: 'Owner',
  avatarKey: null,
  avatarUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const setup = (rows: { role: string }[], required: 'member' | 'admin' | 'owner' | undefined = undefined) => {
  const limit = vi.fn().mockResolvedValue(rows);
  const where = vi.fn().mockReturnValue({ limit });
  const innerJoin = vi.fn().mockReturnValue({ where });
  const from = vi.fn().mockReturnValue({ innerJoin });
  const select = vi.fn().mockReturnValue({ from });
  const db = { select } as unknown as DrizzleDb;
  const reflector = {
    getAllAndOverride: vi.fn().mockReturnValue(required),
  } as unknown as Reflector;
  const guard = new TenantGuard(db, reflector);
  const request: { params?: { tenantId?: string }; user?: AuthUser; membership?: unknown } = {
    params: { tenantId: TENANT_ID },
    user: sessionUser,
  };
  const context = {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard, context, request, select };
};

describe('TenantGuard', () => {
  it('resolves an active membership and enriches the request for downstream guards', async () => {
    const { guard, context, request, select } = setup([{ role: 'admin' }], 'member');
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(select).toHaveBeenCalledTimes(1);
    expect(request.membership).toEqual({ tenantId: TENANT_ID, userId: USER_ID, role: 'admin' });
    expect(request.user).toEqual({ ...sessionUser, tenantId: TENANT_ID, role: 'admin' });
  });

  it('treats a malformed tenant id as 404 without querying', async () => {
    const { guard, context, request, select } = setup([{ role: 'owner' }]);
    request.params = { tenantId: 'not-a-uuid' };
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(NotFoundException);
    expect(select).not.toHaveBeenCalled();
  });

  it('rejects non-members and inactive tenants with 404', async () => {
    const { guard, context } = setup([]);
    await expect(guard.canActivate(context)).rejects.toThrow(new NotFoundException('Tenant not found'));
  });

  it('rejects insufficient roles with 403 naming the required role', async () => {
    const { guard, context } = setup([{ role: 'member' }], 'admin');
    await expect(guard.canActivate(context)).rejects.toThrow(new ForbiddenException('Requires the admin role'));
  });

  it('rejects missing authentication user with 403', async () => {
    const { guard, context, request, select } = setup([{ role: 'owner' }]);
    request.user = undefined;
    await expect(guard.canActivate(context)).rejects.toThrow(new ForbiddenException('Tenant context is required'));
    expect(select).not.toHaveBeenCalled();
  });

  it('defaults to member when no MinRole metadata is present', async () => {
    const { guard, context, request } = setup([{ role: 'member' }], undefined);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.membership).toEqual({ tenantId: TENANT_ID, userId: USER_ID, role: 'member' });
  });
});