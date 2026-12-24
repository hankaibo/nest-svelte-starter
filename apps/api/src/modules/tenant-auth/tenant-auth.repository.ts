import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import {
  memberships,
  tenants,
  userIdentities,
  users,
  type MembershipRow,
  type TenantRow,
  type UserRow,
} from '@core/database/schema/index.js';

export interface AppleUserContext {
  user: UserRow;
  tenant: TenantRow;
  membership: MembershipRow;
}

export interface AppleUserInput {
  sub: string;
  email?: string;
  displayName?: string;
}

export type TenantAuthExecutor = DrizzleDb | Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

function slugify(value: string): string {
  const base = value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || 'tenant';
}

@Injectable()
export class TenantAuthRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async findOrCreateAppleUser(input: AppleUserInput): Promise<AppleUserContext | null> {
    const existing = await this.findIdentityUserId(input.sub);
    if (existing) {
      return this.loadActiveContext(existing, this.db);
    }

    try {
      return await this.db.transaction(async (tx) => {
        const concurrent = await this.findIdentityUserId(input.sub, tx);
        if (concurrent) {
          return this.loadActiveContext(concurrent, tx);
        }

        const label = input.displayName?.trim() || input.email?.split('@')[0] || 'Owner';
        const [user] = await tx
          .insert(users)
          .values({ displayName: label.slice(0, 80) })
          .returning();
        await tx.insert(userIdentities).values({
          userId: user!.id,
          provider: 'apple',
          providerSubject: input.sub,
          email: input.email ?? null,
        });
        const [tenant] = await tx
          .insert(tenants)
          .values({
            name: `${label.slice(0, 100)}'s workspace`.slice(0, 120),
            slug: `${slugify(label)}-${randomBytes(3).toString('hex')}`,
          })
          .returning();
        const [membership] = await tx
          .insert(memberships)
          .values({ tenantId: tenant!.id, userId: user!.id, role: 'owner' })
          .returning();
        return { user: user!, tenant: tenant!, membership: membership! };
      });
    } catch (error) {
      // Another sign-in created the identity concurrently: load the winner's context.
      const concurrent = await this.findIdentityUserId(input.sub);
      if (concurrent) {
        return this.loadActiveContext(concurrent, this.db);
      }
      throw error;
    }
  }

  private async findIdentityUserId(sub: string, conn: TenantAuthExecutor = this.db): Promise<string | null> {
    const [row] = await conn
      .select({ userId: userIdentities.userId })
      .from(userIdentities)
      .where(and(eq(userIdentities.provider, 'apple'), eq(userIdentities.providerSubject, sub)))
      .limit(1);
    return row?.userId ?? null;
  }

  private async loadActiveContext(
    userId: string,
    conn: TenantAuthExecutor,
  ): Promise<AppleUserContext | null> {
    const [row] = await conn
      .select({ user: users, tenant: tenants, membership: memberships })
      .from(users)
      .innerJoin(
        memberships,
        and(eq(memberships.userId, users.id), eq(memberships.status, 'active')),
      )
      .innerJoin(tenants, and(eq(tenants.id, memberships.tenantId), eq(tenants.status, 'active')))
      .where(and(eq(users.id, userId), isNull(users.disabledAt)))
      .limit(1);
    return row ? { user: row.user, tenant: row.tenant, membership: row.membership } : null;
  }
}
