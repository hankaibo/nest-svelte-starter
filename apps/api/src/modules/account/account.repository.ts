import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import {
  fileUploadIntents,
  files,
  memberships,
  sampleItems,
  tenants,
  userIdentities,
  users,
  type FileRow,
  type MembershipRow,
  type SampleItemRow,
  type TenantRow,
  type UserIdentityRow,
  type UserRow,
} from '@core/database/schema/index.js';

export interface MembershipWithTenantRow {
  membership: MembershipRow;
  tenant: TenantRow;
}

@Injectable()
export class AccountRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async findUser(userId: string, conn: DbExecutor = this.db): Promise<UserRow | null> {
    const [row] = await conn.select().from(users).where(eq(users.id, userId)).limit(1);
    return row ?? null;
  }

  async listIdentities(userId: string): Promise<UserIdentityRow[]> {
    return this.db
      .select()
      .from(userIdentities)
      .where(eq(userIdentities.userId, userId))
      .orderBy(asc(userIdentities.createdAt), asc(userIdentities.id));
  }

  /** Every membership (any status) joined with its tenant, oldest tenant first. */
  async listMembershipsWithTenants(
    userId: string,
    conn: DbExecutor = this.db,
  ): Promise<MembershipWithTenantRow[]> {
    const rows = await conn
      .select({ membership: memberships, tenant: tenants })
      .from(memberships)
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .where(eq(memberships.userId, userId))
      .orderBy(asc(tenants.createdAt), asc(tenants.id));
    return rows;
  }

  async lockTenant(conn: DbExecutor, tenantId: string): Promise<TenantRow | null> {
    const [row] = await conn.select().from(tenants).where(eq(tenants.id, tenantId)).for('update');
    return row ?? null;
  }

  async findMembership(conn: DbExecutor, tenantId: string, userId: string): Promise<MembershipRow | null> {
    const [row] = await conn
      .select()
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)))
      .limit(1);
    return row ?? null;
  }

  /** Active owners/members other than `excludeUserId`, read while holding the tenant row lock. */
  async countOtherActiveMembers(
    conn: DbExecutor,
    tenantId: string,
    excludeUserId: string,
  ): Promise<{ members: number; owners: number }> {
    const [row] = await conn
      .select({
        members: sql<number>`count(*) filter (where ${memberships.status} = 'active')::int`,
        owners: sql<number>`count(*) filter (where ${memberships.status} = 'active' and ${memberships.role} = 'owner')::int`,
      })
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), ne(memberships.userId, excludeUserId)));
    return { members: row?.members ?? 0, owners: row?.owners ?? 0 };
  }

  async listActiveFileKeys(conn: DbExecutor, tenantId: string): Promise<Array<{ id: string; key: string }>> {
    return conn
      .select({ id: files.id, key: files.key })
      .from(files)
      .where(and(eq(files.tenantId, tenantId), eq(files.status, 'active')))
      .orderBy(asc(files.createdAt), asc(files.id));
  }

  async listPendingUploadIntentKeys(
    conn: DbExecutor,
    tenantId: string,
  ): Promise<
    Array<{
      id: string;
      tenantId: string;
      visibility: string;
      contentType: string;
      key: string;
    }>
  > {
    return conn
      .select({
        id: fileUploadIntents.id,
        tenantId: fileUploadIntents.tenantId,
        visibility: fileUploadIntents.visibility,
        contentType: fileUploadIntents.contentType,
        key: fileUploadIntents.key,
      })
      .from(fileUploadIntents)
      .where(
        and(eq(fileUploadIntents.tenantId, tenantId), eq(fileUploadIntents.status, 'pending')),
      );
  }

  async deleteMembership(conn: DbExecutor, membershipId: string): Promise<void> {
    await conn.delete(memberships).where(eq(memberships.id, membershipId));
  }

  async deleteTenant(conn: DbExecutor, tenantId: string): Promise<void> {
    await conn.delete(tenants).where(eq(tenants.id, tenantId));
  }

  async deleteUser(conn: DbExecutor, userId: string): Promise<void> {
    await conn.delete(users).where(eq(users.id, userId));
  }

  async listActiveFilesForTenants(tenantIds: string[]): Promise<FileRow[]> {
    if (tenantIds.length === 0) return [];
    return this.db
      .select()
      .from(files)
      .where(and(inArray(files.tenantId, tenantIds), eq(files.status, 'active')))
      .orderBy(asc(files.createdAt), asc(files.id));
  }

  async listSampleItemsForTenants(tenantIds: string[]): Promise<SampleItemRow[]> {
    if (tenantIds.length === 0) return [];
    return this.db
      .select()
      .from(sampleItems)
      .where(inArray(sampleItems.tenantId, tenantIds))
      .orderBy(asc(sampleItems.createdAt), asc(sampleItems.id));
  }
}
