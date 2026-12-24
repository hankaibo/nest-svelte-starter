import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, sql } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import {
  memberships,
  tenants,
  userIdentities,
  users,
  type MembershipRow,
  type TenantRow,
  type UserIdentityRow,
  type UserRow,
} from '@core/database/schema/index.js';
import type { AdminQuery } from '@starter/contracts';

export interface AdminUserDetailRow {
  user: UserRow;
  membership: MembershipRow;
  tenant: TenantRow;
  identities: UserIdentityRow[];
}

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&');

@Injectable()
export class AdminManagementRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async listTenants(query: AdminQuery): Promise<[TenantRow[], number]> {
    const term = query.search?.trim();
    const pattern = term ? `%${escapeLike(term)}%` : undefined;
    const where = pattern ? sql`(${tenants.name} ILIKE ${pattern} OR ${tenants.slug} ILIKE ${pattern})` : undefined;
    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select()
        .from(tenants)
        .where(where)
        .orderBy(desc(tenants.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
      this.db.select({ count: sql<number>`count(*)::int` }).from(tenants).where(where),
    ]);
    return [rows, count];
  }

  async findTenantById(id: string): Promise<TenantRow | null> {
    const [row] = await this.db.select().from(tenants).where(eq(tenants.id, id)).limit(1);
    return row ?? null;
  }

  async listTenantMembers(tenantId: string): Promise<Array<{ membership: MembershipRow; user: UserRow }>> {
    return this.db
      .select({ membership: memberships, user: users })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.tenantId, tenantId))
      .orderBy(desc(memberships.createdAt));
  }

  async listTenantUserIds(tenantId: string): Promise<string[]> {
    const rows = await this.db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(eq(memberships.tenantId, tenantId));
    return rows.map((row) => row.userId);
  }

  async setTenantStatus(id: string, status: 'active' | 'disabled'): Promise<TenantRow | null> {
    const [row] = await this.db
      .update(tenants)
      .set({ status, updatedAt: new Date() })
      .where(eq(tenants.id, id))
      .returning();
    return row ?? null;
  }

  async listUsers(query: AdminQuery): Promise<Array<{ user: UserRow; membership: MembershipRow; tenant: TenantRow }>> {
    const term = query.search?.trim();
    const pattern = term ? `%${escapeLike(term)}%` : undefined;
    const where = pattern ? ilike(users.displayName, pattern) : undefined;
    return this.db
      .select({ user: users, membership: memberships, tenant: tenants })
      .from(users)
      .innerJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.status, 'active')))
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .where(where)
      .orderBy(desc(users.createdAt))
      .limit(query.limit)
      .offset((query.page - 1) * query.limit);
  }

  async countUsers(query: AdminQuery): Promise<number> {
    const term = query.search?.trim();
    const pattern = term ? `%${escapeLike(term)}%` : undefined;
    const where = pattern
      ? and(ilike(users.displayName, pattern), eq(memberships.status, 'active'))
      : eq(memberships.status, 'active');
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .innerJoin(memberships, eq(memberships.userId, users.id))
      .where(where);
    return count;
  }

  async findUserById(id: string): Promise<AdminUserDetailRow | null> {
    const [row] = await this.db
      .select({ user: users, membership: memberships, tenant: tenants })
      .from(users)
      .innerJoin(
        memberships,
        and(eq(memberships.userId, users.id), eq(memberships.status, 'active')),
      )
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .where(eq(users.id, id))
      .limit(1);
    if (!row) return null;
    const identities = await this.db.select().from(userIdentities).where(eq(userIdentities.userId, id));
    return { ...row, identities };
  }

  async setUserStatus(id: string, disabled: boolean): Promise<UserRow | null> {
    const [row] = await this.db
      .update(users)
      .set({
        disabledAt: disabled ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();
    return row ?? null;
  }
}
