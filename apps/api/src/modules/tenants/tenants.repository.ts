import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import {
  memberships,
  tenants,
  users,
  type MembershipRow,
  type TenantRow,
} from '@core/database/schema/index.js';
import {
  PLAN_SOURCE_VALUES,
  TENANT_KIND_VALUES,
  TENANT_ROLE_VALUES,
  type MyTenant,
  type PlanSource,
  type TenantKind,
  type TenantMember,
  type TenantRole,
} from '@starter/contracts';

export const asTenantRole = (value: string): TenantRole =>
  TENANT_ROLE_VALUES.includes(value as TenantRole) ? (value as TenantRole) : 'member';

export const asPlanSource = (value: string): PlanSource =>
  PLAN_SOURCE_VALUES.includes(value as PlanSource) ? (value as PlanSource) : 'default';

export const asTenantKind = (value: string): TenantKind =>
  TENANT_KIND_VALUES.includes(value as TenantKind) ? (value as TenantKind) : 'team';

export interface TenantMemberRow {
  membership: MembershipRow;
  displayName: string | null;
}

export const toTenantMember = (row: TenantMemberRow): TenantMember => ({
  id: row.membership.id,
  tenantId: row.membership.tenantId,
  userId: row.membership.userId,
  displayName: row.displayName,
  role: asTenantRole(row.membership.role),
  status: row.membership.status,
  createdAt: row.membership.createdAt.toISOString(),
});

@Injectable()
export class TenantsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async insertTenant(
    conn: DbExecutor,
    values: { name: string; slug: string; kind?: TenantKind },
  ): Promise<TenantRow> {
    const [row] = await conn.insert(tenants).values(values).returning();
    return row!;
  }

  /** Serializes per-user personal-tenant provisioning without a global lock. */
  async lockUser(
    conn: DbExecutor,
    userId: string,
  ): Promise<{ id: string; displayName: string | null } | null> {
    const [row] = await conn
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    return row ?? null;
  }

  async findPersonalTenant(conn: DbExecutor, userId: string): Promise<MyTenant | null> {
    const [row] = await conn
      .select({
        id: tenants.id,
        name: tenants.name,
        slug: tenants.slug,
        kind: tenants.kind,
        role: memberships.role,
        joinedAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .where(
        and(
          eq(memberships.userId, userId),
          eq(memberships.status, 'active'),
          eq(tenants.status, 'active'),
          eq(tenants.kind, 'personal'),
        ),
      )
      .orderBy(asc(memberships.createdAt), asc(tenants.id))
      .limit(1);
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      kind: asTenantKind(row.kind),
      role: asTenantRole(row.role),
      joinedAt: row.joinedAt.toISOString(),
    };
  }

  async insertMembership(
    conn: DbExecutor,
    values: { tenantId: string; userId: string; role: TenantRole },
  ): Promise<void> {
    await conn.insert(memberships).values(values);
  }

  async findById(id: string, conn: DbExecutor = this.db): Promise<TenantRow | null> {
    const [row] = await conn.select().from(tenants).where(eq(tenants.id, id)).limit(1);
    return row ?? null;
  }

  /** Locks the tenant row to serialize member/owner mutations for one tenant. */
  async lockTenant(conn: DbExecutor, id: string): Promise<TenantRow | null> {
    const [row] = await conn.select().from(tenants).where(eq(tenants.id, id)).for('update');
    return row ?? null;
  }

  async rename(conn: DbExecutor, id: string, name: string): Promise<TenantRow | null> {
    const [row] = await conn
      .update(tenants)
      .set({ name, updatedAt: new Date() })
      .where(eq(tenants.id, id))
      .returning();
    return row ?? null;
  }

  async listMine(userId: string): Promise<MyTenant[]> {
    const rows = await this.db
      .select({
        id: tenants.id,
        name: tenants.name,
        slug: tenants.slug,
        kind: tenants.kind,
        role: memberships.role,
        joinedAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .where(
        and(eq(memberships.userId, userId), eq(memberships.status, 'active'), eq(tenants.status, 'active')),
      )
      .orderBy(asc(tenants.name));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      kind: asTenantKind(row.kind),
      role: asTenantRole(row.role),
      joinedAt: row.joinedAt.toISOString(),
    }));
  }

  async listMembers(tenantId: string): Promise<TenantMemberRow[]> {
    const rows = await this.db
      .select({ membership: memberships, displayName: users.displayName })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.status, 'active')))
      .orderBy(asc(memberships.createdAt), asc(memberships.id));
    return rows;
  }

  async findMemberRow(
    tenantId: string,
    userId: string,
    conn: DbExecutor = this.db,
  ): Promise<TenantMemberRow | null> {
    const [row] = await conn
      .select({ membership: memberships, displayName: users.displayName })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.tenantId, tenantId),
          eq(memberships.userId, userId),
          eq(memberships.status, 'active'),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findActiveMembership(
    conn: DbExecutor,
    tenantId: string,
    userId: string,
  ): Promise<MembershipRow | null> {
    const [row] = await conn
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.tenantId, tenantId),
          eq(memberships.userId, userId),
          eq(memberships.status, 'active'),
        ),
      )
      .limit(1);
    return row ?? null;
  }
}
