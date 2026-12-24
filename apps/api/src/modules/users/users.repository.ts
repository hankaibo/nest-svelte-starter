import { Inject, Injectable } from '@nestjs/common';
import { Storage } from '@nestjs/storage';
import { and, desc, eq, ilike, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { memberships, tenants, users, type UserRow } from '@core/database/schema/index.js';
import { TENANT_ROLE_VALUES, type TenantRole } from '@starter/contracts';
import type { AuthUser } from '@modules/tenant-auth/tenant-auth.types.js';

export type DbExecutor = DrizzleDb | Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&');

function toAuthUser(
  row: UserRow,
  tenantId: string,
  role: string,
  storage: Storage,
): AuthUser {
  return {
    id: row.id,
    displayName: row.displayName ?? null,
    tenantId,
    role: TENANT_ROLE_VALUES.includes(role as TenantRole) ? (role as TenantRole) : 'member',
    avatarKey: row.avatarKey ?? null,
    avatarUrl: row.avatarKey ? storage.disk().url(row.avatarKey) : null,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class UsersRepository {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly storage: Storage,
  ) {}

  /** Active user with exactly one active membership in an active tenant. */
  async findAuthUser(userId: string, conn: DbExecutor = this.db): Promise<AuthUser | null> {
    const [row] = await conn
      .select({ user: users, membership: memberships })
      .from(users)
      .innerJoin(
        memberships,
        and(eq(memberships.userId, users.id), eq(memberships.status, 'active')),
      )
      .innerJoin(tenants, and(eq(tenants.id, memberships.tenantId), eq(tenants.status, 'active')))
      .where(and(eq(users.id, userId), isNull(users.disabledAt)))
      .limit(1);
    return row ? toAuthUser(row.user, row.membership.tenantId, row.membership.role, this.storage) : null;
  }

  async findById(userId: string): Promise<UserRow | null> {
    const [row] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    return row ?? null;
  }

  async listPaginated(query: {
    page: number;
    limit: number;
    search?: string;
  }): Promise<[UserRow[], number]> {
    const term = query.search?.trim();
    const pattern = term ? `%${escapeLike(term)}%` : undefined;
    const where = pattern ? ilike(users.displayName, pattern) : undefined;
    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select()
        .from(users)
        .where(where)
        .orderBy(desc(users.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
      this.db.select({ count: sql<number>`count(*)::int` }).from(users).where(where),
    ]);
    return [rows, count];
  }

  async updateDisplayName(userId: string, displayName: string | null): Promise<AuthUser | null> {
    const rows = await this.db
      .update(users)
      .set({ displayName, updatedAt: new Date() })
      .where(and(eq(users.id, userId), isNull(users.disabledAt)))
      .returning({ id: users.id });
    if (rows.length === 0) return null;
    return this.findAuthUser(userId);
  }

  async updateAvatarKey(userId: string, avatarKey: string | null): Promise<AuthUser | null> {
    const rows = await this.db
      .update(users)
      .set({ avatarKey, updatedAt: new Date() })
      .where(and(eq(users.id, userId), isNull(users.disabledAt)))
      .returning({ id: users.id });
    if (rows.length === 0) return null;
    return this.findAuthUser(userId);
  }

  async setDisabled(userId: string, disabled: boolean, conn: DbExecutor = this.db): Promise<UserRow | null> {
    const now = new Date();
    const [row] = await conn
      .update(users)
      .set({ disabledAt: disabled ? now : null, updatedAt: now })
      .where(eq(users.id, userId))
      .returning();
    return row ?? null;
  }
}
