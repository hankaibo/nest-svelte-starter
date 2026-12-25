import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import {
  platformAdmins,
  platformAuditEvents,
  type PlatformAdminRow,
} from '@core/database/schema/index.js';

export interface CreatePlatformAdminValues {
  email: string;
  passwordHash: string;
  displayName: string | null;
  role?: 'superadmin' | 'admin';
}

export interface PlatformAuditEntry {
  actorAdminId: string;
  targetAdminId: string;
  action: string;
  data?: Record<string, unknown>;
}

export interface PlatformAuditEventWithAdmins {
  event: typeof platformAuditEvents.$inferSelect;
  actorEmail: string;
  actorDisplayName: string | null;
  targetEmail: string;
  targetDisplayName: string | null;
}

@Injectable()
export class PlatformAdminRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  /** Serializes admin governance writes so concurrent disables cannot leave zero active admins. */
  async lockGovernance(conn: DbExecutor): Promise<void> {
    await conn.execute(sql`SELECT pg_advisory_xact_lock(hashtext('platform-admins:governance'))`);
  }

  async findByEmail(email: string, conn: DbExecutor = this.db): Promise<PlatformAdminRow | null> {
    const [row] = await conn
      .select()
      .from(platformAdmins)
      .where(eq(platformAdmins.email, email.toLowerCase()))
      .limit(1);
    return row ?? null;
  }

  async findById(id: string, conn: DbExecutor = this.db): Promise<PlatformAdminRow | null> {
    const [row] = await conn.select().from(platformAdmins).where(eq(platformAdmins.id, id)).limit(1);
    return row ?? null;
  }

  async lockById(conn: DbExecutor, id: string): Promise<PlatformAdminRow | null> {
    const [row] = await conn.select().from(platformAdmins).where(eq(platformAdmins.id, id)).for('update');
    return row ?? null;
  }

  async list(): Promise<PlatformAdminRow[]> {
    return this.db.select().from(platformAdmins).orderBy(asc(platformAdmins.createdAt), asc(platformAdmins.id));
  }

  async countActive(conn: DbExecutor = this.db, role?: 'superadmin' | 'admin'): Promise<number> {
    const condition = role
      ? and(isNull(platformAdmins.disabledAt), eq(platformAdmins.role, role))
      : isNull(platformAdmins.disabledAt);
    const [row] = await conn
      .select({ count: sql<number>`count(*)::int` })
      .from(platformAdmins)
      .where(condition);
    return Number(row?.count ?? 0);
  }

  async create(values: CreatePlatformAdminValues, conn: DbExecutor = this.db): Promise<PlatformAdminRow> {
    const [row] = await conn.insert(platformAdmins).values(values).returning();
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
  async updatePassword(
    id: string,
    passwordHash: string,
    conn: DbExecutor = this.db,
  ): Promise<PlatformAdminRow | null> {
    const [row] = await conn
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
  async setDisabled(
    id: string,
    disabled: boolean,
    conn: DbExecutor = this.db,
  ): Promise<PlatformAdminRow | null> {
    const [row] = await conn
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

  async recordAudit(conn: DbExecutor, entry: PlatformAuditEntry): Promise<void> {
    await conn.insert(platformAuditEvents).values({
      actorAdminId: entry.actorAdminId,
      targetAdminId: entry.targetAdminId,
      action: entry.action,
      data: entry.data ?? {},
    });
  }

  async listAuditEvents(limit: number): Promise<PlatformAuditEventWithAdmins[]> {
    const actor = alias(platformAdmins, 'actor');
    const target = alias(platformAdmins, 'target');
    return this.db
      .select({
        event: platformAuditEvents,
        actorEmail: actor.email,
        actorDisplayName: actor.displayName,
        targetEmail: target.email,
        targetDisplayName: target.displayName,
      })
      .from(platformAuditEvents)
      .innerJoin(actor, eq(actor.id, platformAuditEvents.actorAdminId))
      .innerJoin(target, eq(target.id, platformAuditEvents.targetAdminId))
      .orderBy(desc(platformAuditEvents.createdAt), desc(platformAuditEvents.id))
      .limit(limit);
  }
}
