import { randomBytes } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type {
  CreateTenantInput,
  MyTenant,
  Tenant,
  TenantMember,
  UpdateTenantInput,
} from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import type { TenantRow } from '@core/database/schema/index.js';
import { audit } from '@modules/audit/audit.js';
import type { Membership } from './membership.js';
import { TenantsRepository, asPlanSource, asTenantKind, asTenantRole, toTenantMember } from './tenants.repository.js';

export const toTenant = (row: TenantRow): Tenant => ({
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

/** Display-only identifier: `slugify(name)-<6 hex>`. Never used to resolve tenants. */
export const slugFor = (name: string): string => {
  const base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'tenant'}-${randomBytes(3).toString('hex')}`;
};

@Injectable()
export class TenantsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly repository: TenantsRepository,
  ) {}

  /** Creates the tenant, its first owner membership and the `tenant.created` audit row atomically. */
  async create(userId: string, dto: CreateTenantInput): Promise<MyTenant> {
    const tenant = await this.db.transaction(async (tx) => {
      const created = await this.repository.insertTenant(tx, {
        name: dto.name,
        slug: slugFor(dto.name),
        kind: 'team',
      });
      await this.repository.insertMembership(tx, { tenantId: created.id, userId, role: 'owner' });
      await audit(tx, {
        tenantId: created.id,
        actorId: userId,
        action: 'tenant.created',
        data: { name: created.name },
      });
      return created;
    });
    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      kind: 'team',
      role: 'owner',
      joinedAt: tenant.createdAt.toISOString(),
    };
  }

  /**
   * Returns the caller's personal tenant, creating it atomically on first call.
   * Idempotent and safe under concurrent calls (serialized by locking the user row).
   */
  async ensurePersonal(userId: string): Promise<MyTenant> {
    return this.db.transaction(async (tx) => {
      const user = await this.repository.lockUser(tx, userId);
      if (!user) throw new NotFoundException('User not found');
      const existing = await this.repository.findPersonalTenant(tx, userId);
      if (existing) return existing;
      const displayName = user.displayName?.trim();
      const name = (displayName ? `${displayName} 的空间` : '我的空间').slice(0, 100);
      const created = await this.repository.insertTenant(tx, {
        name,
        slug: slugFor(name),
        kind: 'personal',
      });
      await this.repository.insertMembership(tx, { tenantId: created.id, userId, role: 'owner' });
      await audit(tx, {
        tenantId: created.id,
        actorId: userId,
        action: 'tenant.created',
        data: { name: created.name, kind: 'personal' },
      });
      return {
        id: created.id,
        name: created.name,
        slug: created.slug,
        kind: 'personal',
        role: 'owner',
        joinedAt: created.createdAt.toISOString(),
      };
    });
  }

  listMine(userId: string): Promise<MyTenant[]> {
    return this.repository.listMine(userId);
  }

  async rename(actor: Membership, dto: UpdateTenantInput): Promise<Tenant> {
    return this.db.transaction(async (tx) => {
      const current = await this.repository.lockTenant(tx, actor.tenantId);
      if (!current) throw new NotFoundException('Tenant not found');
      const renamed = await this.repository.rename(tx, actor.tenantId, dto.name);
      if (!renamed) throw new NotFoundException('Tenant not found');
      await audit(tx, {
        tenantId: actor.tenantId,
        actorId: actor.userId,
        action: 'tenant.renamed',
        data: { from: current.name, to: renamed.name },
      });
      return toTenant(renamed);
    });
  }

  async listMembers(actor: Membership): Promise<TenantMember[]> {
    const rows = await this.repository.listMembers(actor.tenantId);
    return rows.map(toTenantMember);
  }
}

export { asTenantRole };
