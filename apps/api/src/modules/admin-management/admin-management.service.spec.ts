import { NotFoundException } from '@nestjs/common';
import type { TokenService } from '@nestjs/authentication';
import { describe, expect, it, vi } from 'vitest';
import type { TenantRow, UserRow } from '@core/database/schema/index.js';
import type { AdminManagementRepository } from './admin-management.repository.js';
import { AdminManagementService } from './admin-management.service.js';

const tenant: TenantRow = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Demo',
  slug: 'demo-abcd',
  kind: 'team',
  status: 'active',
  plan: 'free',
  planSource: 'default',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};
const user: UserRow = {
  id: '11111111-1111-4111-8111-111111111111',
  displayName: 'Owner',
  avatarKey: null,
  disabledAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const setup = () => {
  const repository = {
    listTenants: vi.fn().mockResolvedValue([[tenant], 1]),
    findTenantById: vi.fn().mockResolvedValue(tenant),
    listTenantMembers: vi.fn().mockResolvedValue([]),
    setTenantStatus: vi.fn().mockResolvedValue({ ...tenant, status: 'disabled' }),
    listTenantUserIds: vi.fn().mockResolvedValue([user.id]),
    listUsers: vi.fn().mockResolvedValue([{ user, tenantCount: 2 }]),
    countUsers: vi.fn().mockResolvedValue(1),
    findUserById: vi.fn().mockResolvedValue({
      user,
      tenantCount: 1,
      memberships: [
        {
          membership: {
            id: '33333333-3333-4333-8333-333333333333',
            tenantId: tenant.id,
            userId: user.id,
            role: 'owner',
            status: 'active',
            createdAt: user.createdAt,
            updatedAt: user.createdAt,
          },
          tenant,
        },
      ],
      identities: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          userId: user.id,
          provider: 'apple',
          providerSubject: 'apple-sub',
          email: 'owner@example.com',
          createdAt: user.createdAt,
        },
      ],
    }),
    setUserStatus: vi.fn().mockResolvedValue({ ...user, disabledAt: new Date('2026-02-01T00:00:00.000Z') }),
  };
  const tokenService = { revokeAll: vi.fn().mockResolvedValue(undefined) };
  const service = new AdminManagementService(
    repository as unknown as AdminManagementRepository,
    tokenService as unknown as TokenService,
    { disk: () => ({ url: (key: string) => `https://api.test/files/${key}` }) } as never,
  );
  return { repository, tokenService, service };
};

describe('AdminManagementService', () => {
  it('lists tenants and users with pagination', async () => {
    const { service } = setup();
    await expect(service.listTenants({ page: 1, limit: 20 })).resolves.toEqual({
      data: [
        {
          id: tenant.id,
          name: 'Demo',
          slug: 'demo-abcd',
          kind: 'team',
          status: 'active',
          plan: 'free',
          planSource: 'default',
          createdAt: tenant.createdAt.toISOString(),
          updatedAt: tenant.updatedAt.toISOString(),
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
      hasNextPage: false,
    });
    await expect(service.listUsers({ page: 1, limit: 20 })).resolves.toMatchObject({
      total: 1,
      data: [{ id: user.id, displayName: 'Owner', tenantCount: 2 }],
    });
  });

  it('returns a user detail with identities and all tenant memberships', async () => {
    const { service } = setup();
    await expect(service.getUser(user.id)).resolves.toMatchObject({
      id: user.id,
      tenantCount: 1,
      identities: [{ provider: 'apple', providerSubject: 'apple-sub', email: 'owner@example.com' }],
      memberships: [
        {
          tenantId: tenant.id,
          tenantName: 'Demo',
          tenantSlug: 'demo-abcd',
          role: 'owner',
          status: 'active',
        },
      ],
    });
  });

  it('returns a tenant detail with members', async () => {
    const { repository, service } = setup();
    repository.findTenantById.mockResolvedValue(tenant);
    await expect(service.getTenant(tenant.id)).resolves.toMatchObject({ id: tenant.id, members: [] });
  });

  it('disables a tenant and revokes refresh tokens of its members', async () => {
    const { repository, tokenService, service } = setup();
    await expect(service.setTenantStatus(tenant.id, { status: 'disabled' })).resolves.toMatchObject({
      status: 'disabled',
    });
    expect(repository.setTenantStatus).toHaveBeenCalledWith(tenant.id, 'disabled');
    expect(repository.listTenantUserIds).toHaveBeenCalledWith(tenant.id);
    expect(tokenService.revokeAll).toHaveBeenCalledWith(user.id);
  });

  it('does not revoke tokens when enabling a tenant', async () => {
    const { tokenService, service } = setup();
    await service.setTenantStatus(tenant.id, { status: 'active' });
    expect(tokenService.revokeAll).not.toHaveBeenCalled();
  });

  it('disables a user and revokes their refresh tokens', async () => {
    const { repository, tokenService, service } = setup();
    await expect(service.setUserStatus(user.id, { disabled: true })).resolves.toMatchObject({
      disabled: true,
    });
    expect(repository.setUserStatus).toHaveBeenCalledWith(user.id, true);
    expect(tokenService.revokeAll).toHaveBeenCalledWith(user.id);
  });

  it('maps missing tenant/user to 404', async () => {
    const { repository, service } = setup();
    repository.setTenantStatus.mockResolvedValue(null);
    repository.setUserStatus.mockResolvedValue(null);
    repository.findTenantById.mockResolvedValue(null);
    repository.findUserById.mockResolvedValue(null);
    await expect(service.getTenant(tenant.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.getUser(user.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.setTenantStatus(tenant.id, { status: 'disabled' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.setUserStatus(user.id, { disabled: true })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
