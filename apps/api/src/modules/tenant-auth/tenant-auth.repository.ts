import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { userIdentities, users, type UserRow } from '@core/database/schema/index.js';

export interface AppleUserInput {
  sub: string;
  email?: string;
  displayName?: string;
}

export type TenantAuthExecutor = DrizzleDb | Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

@Injectable()
export class TenantAuthRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /** Creates the identity only; tenant membership is always explicit (POST /tenants or a tenant extension). */
  async findOrCreateAppleUser(input: AppleUserInput): Promise<UserRow | null> {
    const existing = await this.findIdentityUserId(input.sub);
    if (existing) {
      return this.findActiveUser(existing, this.db);
    }

    try {
      return await this.db.transaction(async (tx) => {
        const concurrent = await this.findIdentityUserId(input.sub, tx);
        if (concurrent) {
          return this.findActiveUser(concurrent, tx);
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
        return user!;
      });
    } catch (error) {
      // Another sign-in created the identity concurrently: load the winner's user.
      const concurrent = await this.findIdentityUserId(input.sub);
      if (concurrent) {
        return this.findActiveUser(concurrent, this.db);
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

  private async findActiveUser(userId: string, conn: TenantAuthExecutor): Promise<UserRow | null> {
    const [row] = await conn
      .select()
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.disabledAt)))
      .limit(1);
    return row ?? null;
  }
}