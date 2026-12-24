import { Inject, Injectable } from '@nestjs/common';
import { Storage } from '@nestjs/storage';
import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { users, type UserRow } from '@core/database/schema/users.js';
import type { AdminUserRecord, AuthUser, UserRole } from './user.types.js';

export type DbExecutor = DrizzleDb | Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

export const normalizeEmail = (email: string): string => email.trim().normalize('NFC').toLowerCase();

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&');

function toAuthUser(row: UserRow, storage: Storage): AuthUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName ?? null,
    emailVerified: row.emailVerified,
    roles: (row.roles ?? ['user']) as UserRole[],
    createdAt: row.createdAt,
    avatarKey: row.avatarKey ?? null,
    avatarUrl: row.avatarKey ? storage.disk().url(row.avatarKey) : null,
  };
}

function toAdminUserRecord(row: UserRow, storage: Storage): AdminUserRecord {
  return { ...toAuthUser(row, storage), disabledAt: row.disabledAt ?? null };
}

@Injectable()
export class UsersRepository {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly storage: Storage,
  ) {}

  async create(
    email: string,
    options: { passwordHash?: string | null; displayName?: string | null; emailVerified?: boolean } = {},
  ): Promise<AuthUser> {
    const [row] = await this.db
      .insert(users)
      .values({
        email: normalizeEmail(email),
        passwordHash: options.passwordHash ?? null,
        displayName: options.displayName ?? null,
        emailVerified: options.emailVerified ?? false,
        roles: ['user'],
      })
      .returning();
    return toAuthUser(row, this.storage);
  }

  async findById(id: string): Promise<AuthUser | null> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ? toAuthUser(row, this.storage) : null;
  }

  async findActiveById(id: string): Promise<AuthUser | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, id), isNull(users.disabledAt)))
      .limit(1);
    return row ? toAuthUser(row, this.storage) : null;
  }

  async findAdminById(id: string): Promise<AdminUserRecord | null> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ? toAdminUserRecord(row, this.storage) : null;
  }

  async listPaginated(query: {
    page: number;
    limit: number;
    search?: string;
  }): Promise<[AdminUserRecord[], number]> {
    const term = query.search?.trim();
    const pattern = term ? `%${escapeLike(term)}%` : undefined;
    const where = pattern ? or(ilike(users.email, pattern), ilike(users.displayName, pattern)) : undefined;
    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select()
        .from(users)
        .where(where)
        .orderBy(desc(users.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(users)
        .where(where),
    ]);
    return [rows.map((row) => toAdminUserRecord(row, this.storage)), count];
  }

  /** Locks the active admins (ordered, so concurrent callers queue) and returns their ids. */
  async lockActiveAdminIds(conn: DbExecutor = this.db): Promise<string[]> {
    const rows = await conn
      .select({ id: users.id })
      .from(users)
      .where(and(sql`${users.roles} @> ARRAY['admin']::varchar[]`, isNull(users.disabledAt)))
      .orderBy(users.id)
      .for('update');
    return rows.map((row) => row.id);
  }

  async updateRoles(
    userId: string,
    roles: UserRole[],
    conn: DbExecutor = this.db,
  ): Promise<AdminUserRecord | null> {
    const [row] = await conn
      .update(users)
      .set({ roles, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return row ? toAdminUserRecord(row, this.storage) : null;
  }

  async setDisabled(
    userId: string,
    disabled: boolean,
    conn: DbExecutor = this.db,
  ): Promise<AdminUserRecord | null> {
    const now = new Date();
    const [row] = await conn
      .update(users)
      .set({ disabledAt: disabled ? now : null, updatedAt: now })
      .where(eq(users.id, userId))
      .returning();
    return row ? toAdminUserRecord(row, this.storage) : null;
  }

  async findByEmail(email: string): Promise<AuthUser | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, normalizeEmail(email)))
      .limit(1);
    return row ? toAuthUser(row, this.storage) : null;
  }

  async findCredentials(
    email: string,
  ): Promise<{ user: AuthUser; passwordHash: string | null; disabledAt: Date | null } | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, normalizeEmail(email)))
      .limit(1);
    return row
      ? { user: toAuthUser(row, this.storage), passwordHash: row.passwordHash ?? null, disabledAt: row.disabledAt ?? null }
      : null;
  }

  async findAccountByEmail(
    email: string,
  ): Promise<{ id: string; email: string; passwordHash: string | null } | null> {
    const [row] = await this.db
      .select({ id: users.id, email: users.email, passwordHash: users.passwordHash })
      .from(users)
      .where(and(eq(users.email, normalizeEmail(email)), isNull(users.disabledAt)))
      .limit(1);
    return row ? { id: row.id, email: row.email, passwordHash: row.passwordHash ?? null } : null;
  }

  async updatePassword(userId: string, passwordHash: string): Promise<void> {
    await this.db.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, userId));
  }

  async updateDisplayName(userId: string, displayName: string | null): Promise<AuthUser | null> {
    const [row] = await this.db
      .update(users)
      .set({ displayName, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return row ? toAuthUser(row, this.storage) : null;
  }

  async updateAvatarKey(userId: string, key: string | null): Promise<AuthUser | null> {
    const [row] = await this.db
      .update(users)
      .set({ avatarKey: key, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return row ? toAuthUser(row, this.storage) : null;
  }

  async markVerified(userId: string, email: string): Promise<boolean> {
    const rows = await this.db
      .update(users)
      .set({ emailVerified: true, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ id: users.id, email: users.email });
    return rows.some((row) => row.email === email);
  }
}
