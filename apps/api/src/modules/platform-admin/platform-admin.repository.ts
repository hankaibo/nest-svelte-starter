import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { platformAdmins, type PlatformAdminRow } from '@core/database/schema/index.js';

export interface CreatePlatformAdminValues {
  email: string;
  passwordHash: string;
  displayName: string | null;
}

@Injectable()
export class PlatformAdminRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async findByEmail(email: string): Promise<PlatformAdminRow | null> {
    const [row] = await this.db
      .select()
      .from(platformAdmins)
      .where(eq(platformAdmins.email, email.toLowerCase()))
      .limit(1);
    return row ?? null;
  }

  async findById(id: string): Promise<PlatformAdminRow | null> {
    const [row] = await this.db.select().from(platformAdmins).where(eq(platformAdmins.id, id)).limit(1);
    return row ?? null;
  }

  async list(): Promise<PlatformAdminRow[]> {
    return this.db.select().from(platformAdmins).orderBy(asc(platformAdmins.createdAt), asc(platformAdmins.id));
  }

  async countActive(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(platformAdmins)
      .where(isNull(platformAdmins.disabledAt));
    return Number(row?.count ?? 0);
  }

  async create(values: CreatePlatformAdminValues): Promise<PlatformAdminRow> {
    const [row] = await this.db.insert(platformAdmins).values(values).returning();
    return row!;
  }

  /** Atomically increments the failure counter and locks the account when the threshold is reached. */
  async recordFailedLogin(
    id: string,
    threshold: number,
    lockSeconds: number,
  ): Promise<{ lockedUntil: Date | null }> {
    const [row] = await this.db
      .update(platformAdmins)
      .set({
        failedLoginAttempts: sql`
          CASE WHEN ${platformAdmins.failedLoginAttempts} + 1 >= ${threshold}
            THEN 0 ELSE ${platformAdmins.failedLoginAttempts} + 1 END
        `,
        lockedUntil: sql`
          CASE WHEN ${platformAdmins.failedLoginAttempts} + 1 >= ${threshold}
            THEN now() + make_interval(secs => ${lockSeconds})
            ELSE ${platformAdmins.lockedUntil} END
        `,
        updatedAt: new Date(),
      })
      .where(eq(platformAdmins.id, id))
      .returning({ lockedUntil: platformAdmins.lockedUntil });
    return { lockedUntil: row?.lockedUntil ?? null };
  }

  async clearLoginFailures(id: string): Promise<void> {
    await this.db
      .update(platformAdmins)
      .set({ failedLoginAttempts: 0, lockedUntil: null, updatedAt: new Date() })
      .where(eq(platformAdmins.id, id));
  }

  /** Sets the password, clears lockout counters and invalidates every issued admin JWT. */
  async updatePassword(id: string, passwordHash: string): Promise<PlatformAdminRow | null> {
    const [row] = await this.db
      .update(platformAdmins)
      .set({
        passwordHash,
        failedLoginAttempts: 0,
        lockedUntil: null,
        tokenVersion: sql`${platformAdmins.tokenVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(platformAdmins.id, id))
      .returning();
    return row ?? null;
  }

  /** Enables/disables an admin and bumps tokenVersion so existing JWTs stop working immediately. */
  async setDisabled(id: string, disabled: boolean): Promise<PlatformAdminRow | null> {
    const [row] = await this.db
      .update(platformAdmins)
      .set({
        disabledAt: disabled ? new Date() : null,
        tokenVersion: sql`${platformAdmins.tokenVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(platformAdmins.id, id))
      .returning();
    return row ?? null;
  }
}
