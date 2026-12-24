import { Injectable, NotFoundException } from '@nestjs/common';
import { TokenService } from '@nestjs/authentication';
import { Storage } from '@nestjs/storage';
import { TENANT_ROLE_VALUES, type TenantRole } from '@starter/contracts';
import type {
  AdminQuery,
  AdminTenantDetail,
  AdminTenantUser,
  AdminUserDetail,
  SetTenantStatusInput,
  SetTenantUserStatusInput,
  Tenant,
} from '@starter/contracts';
import type { TenantRow, UserRow } from '@core/database/schema/index.js';
import { paginate } from '@shared/pagination.js';
import { asTenantKind, asPlanSource } from '@modules/tenants/tenants.repository.js';
import { AdminManagementRepository } from './admin-management.repository.js';

type StorageUrl = (key: string) => string;

const storageUrl =
  (storage: Storage): StorageUrl =>
  (key) =>
    storage.disk().url(key);

const toTenant = (row: TenantRow): Tenant => ({
  id: row.id,
  name: row.name,
  slug: row.slug,
  kind: asTenantKind(row.kind),
  status: row.status === 'disabled' ? 'disabled' : 'active',
  plan: row.plan,
  planSource: asPlanSource(row.planSource),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const asTenantRole = (value: string): TenantRole =>
  TENANT_ROLE_VALUES.includes(value as TenantRole) ? (value as TenantRole) : 'member';

const toAdminTenantUser = (user: UserRow, tenantCount: number, storage: StorageUrl): AdminTenantUser => ({
  id: user.id,
  displayName: user.displayName ?? null,
  avatarKey: user.avatarKey ?? null,
  avatarUrl: user.avatarKey ? storage(user.avatarKey) : null,
  disabledAt: user.disabledAt ? user.disabledAt.toISOString() : null,
  createdAt: user.createdAt.toISOString(),
  tenantCount,
});

@Injectable()
export class AdminManagementService {
  constructor(
    private readonly repository: AdminManagementRepository,
    private readonly tokenService: TokenService,
    storage: Storage,
  ) {
    this.storageUrlFor = storageUrl(storage);
  }

  private readonly storageUrlFor: StorageUrl;

  async listTenants(query: AdminQuery) {
    const [rows, total] = await this.repository.listTenants(query);
    return paginate(rows.map(toTenant), total, query.page, query.limit);
  }

  async getTenant(id: string): Promise<AdminTenantDetail> {
    const tenant = await this.repository.findTenantById(id);
    if (!tenant) throw new NotFoundException('Tenant not found');
    const members = await this.repository.listTenantMembers(id);
    return {
      ...toTenant(tenant),
      members: members.map(({ membership, user }) => ({
        id: membership.id,
        tenantId: membership.tenantId,
        userId: membership.userId,
        displayName: user.displayName ?? null,
        role: asTenantRole(membership.role),
        status: membership.status,
        createdAt: membership.createdAt.toISOString(),
      })),
    };
  }

  async setTenantStatus(id: string, input: SetTenantStatusInput): Promise<Tenant> {
    const updated = await this.repository.setTenantStatus(id, input.status);
    if (!updated) throw new NotFoundException('Tenant not found');
    if (input.status === 'disabled') {
      const userIds = await this.repository.listTenantUserIds(id);
      await Promise.all(userIds.map((userId) => this.tokenService.revokeAll(userId)));
    }
    return toTenant(updated);
  }

  async listUsers(query: AdminQuery) {
    const [rows, total] = await Promise.all([
      this.repository.listUsers(query),
      this.repository.countUsers(query),
    ]);
    return paginate(
      rows.map(({ user, tenantCount }) => toAdminTenantUser(user, tenantCount, this.storageUrlFor)),
      total,
      query.page,
      query.limit,
    );
  }

  async getUser(id: string): Promise<AdminUserDetail> {
    const detail = await this.repository.findUserById(id);
    if (!detail) throw new NotFoundException('User not found');
    return {
      ...toAdminTenantUser(detail.user, detail.tenantCount, this.storageUrlFor),
      identities: detail.identities.map((identity) => ({
        provider: identity.provider,
        providerSubject: identity.providerSubject,
        email: identity.email ?? null,
      })),
      memberships: detail.memberships.map(({ membership, tenant }) => ({
        id: membership.id,
        tenantId: tenant.id,
        tenantName: tenant.name,
        tenantSlug: tenant.slug,
        role: asTenantRole(membership.role),
        status: membership.status,
        createdAt: membership.createdAt.toISOString(),
      })),
    };
  }

  async setUserStatus(id: string, input: SetTenantUserStatusInput): Promise<{ disabled: boolean }> {
    const updated = await this.repository.setUserStatus(id, input.disabled);
    if (!updated) throw new NotFoundException('User not found');
    if (input.disabled) {
      await this.tokenService.revokeAll(id);
    }
    return { disabled: input.disabled };
  }
}
