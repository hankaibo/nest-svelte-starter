import { Inject, Injectable } from '@nestjs/common';
import { Storage } from '@nestjs/storage';
import { and, desc, eq, ilike, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { users, type UserRow } from '@core/database/schema/index.js';
import type { SessionUser } from '@modules/tenant-auth/tenant-auth.types.js';

export type DbExecutor = DrizzleDb | Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&');

function toSessionUser(row: UserRow, storage: Storage): SessionUser {
  return {
    id: row.id,
    displayName: row.displayName ?? null,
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

  /** Active user identity only; tenant membership is resolved by TenantGuard per request. */
  async findSessionUser(userId: string, conn: DbExecutor = this.db): Promise<SessionUser | null> {
    const [row] = await conn
      .select()
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.disabledAt)))
      .limit(1);
    return row ? toSessionUser(row, this.storage) : null;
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

  async updateDisplayName(userId: string, displayName: string | null): Promise<SessionUser | null> {
    const rows = await this.db
      .update(users)
      .set({ displayName, updatedAt: new Date() })
      .where(and(eq(users.id, userId), isNull(users.disabledAt)))
      .returning({ id: users.id });
    if (rows.length === 0) return null;
    return this.findSessionUser(userId);
  }

  async updateAvatarKey(userId: string, avatarKey: string | null): Promise<SessionUser | null> {
    const rows = await this.db
      .update(users)
      .set({ avatarKey, updatedAt: new Date() })
      .where(and(eq(users.id, userId), isNull(users.disabledAt)))
      .returning({ id: users.id });
    if (rows.length === 0) return null;
    return this.findSessionUser(userId);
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