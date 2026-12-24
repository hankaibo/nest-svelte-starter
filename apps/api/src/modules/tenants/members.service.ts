import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, exists, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { TenantMember, TenantRole } from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import { memberships } from '@core/database/schema/index.js';
import { audit } from '@modules/audit/audit.js';
import type { Membership } from './membership.js';
import { TenantsRepository, asTenantRole, toTenantMember } from './tenants.repository.js';

const otherOwners = alias(memberships, 'other_owners');

/** Admins may only manage non-owner members; owners may manage everyone. */
const manageableBy = (operatorRole: TenantRole) =>
  operatorRole === 'owner' ? undefined : ne(memberships.role, 'owner');

@Injectable()
export class MembersService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly repository: TenantsRepository,
  ) {}

  /**
   * True when changing/removing the target `memberships` row would still leave an active owner
   * in the same tenant. Evaluated inside the conditional UPDATE/DELETE so concurrent
   * demotions of the last two owners cannot both succeed.
   */
  private leavesAnOwner() {
    return or(
      ne(memberships.role, 'owner'),
      exists(
        this.db
          .select({ one: sql`1` })
          .from(otherOwners)
          .where(
            and(
              eq(otherOwners.tenantId, memberships.tenantId),
              eq(otherOwners.status, 'active'),
              eq(otherOwners.role, 'owner'),
              ne(otherOwners.id, memberships.id),
            ),
          ),
      ),
    );
  }

  async changeRole(actor: Membership, targetUserId: string, role: TenantRole): Promise<TenantMember> {
    return this.db.transaction(async (tx) => {
      const operator = await this.lockAndReadOperator(tx, actor);
      if (role === 'owner' && operator.role !== 'owner') {
        throw new ForbiddenException('Only owners can grant the owner role');
      }
      // An admin cannot promote themselves (or another admin) to owner, nor touch an owner.
      const updated = await tx
        .update(memberships)
        .set({ role, updatedAt: new Date() })
        .where(
          and(
            eq(memberships.tenantId, actor.tenantId),
            eq(memberships.userId, targetUserId),
            eq(memberships.status, 'active'),
            manageableBy(operator.role),
            role !== 'owner' ? this.leavesAnOwner() : undefined,
          ),
        )
        .returning({ id: memberships.id });
      if (updated.length === 0) {
        return this.refuse(tx, actor, operator.role, targetUserId);
      }
      const member = await this.repository.findMemberRow(actor.tenantId, targetUserId, tx);
      await audit(tx, {
        tenantId: actor.tenantId,
        actorId: actor.userId,
        action: 'member.role_changed',
        data: { userId: targetUserId, role },
      });
      return toTenantMember(member!);
    });
  }

  async remove(actor: Membership, targetUserId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const operator = await this.lockAndReadOperator(tx, actor);
      const deleted = await tx
        .delete(memberships)
        .where(
          and(
            eq(memberships.tenantId, actor.tenantId),
            eq(memberships.userId, targetUserId),
            eq(memberships.status, 'active'),
            manageableBy(operator.role),
            this.leavesAnOwner(),
          ),
        )
        .returning({ id: memberships.id });
      if (deleted.length === 0) {
        await this.refuse(tx, actor, operator.role, targetUserId);
      }
      await audit(tx, {
        tenantId: actor.tenantId,
        actorId: actor.userId,
        action: 'member.removed',
        data: { userId: targetUserId },
      });
    });
  }

  /** Serializes member mutations per tenant, then re-reads the operator's live role under the lock. */
  private async lockAndReadOperator(
    tx: DbExecutor,
    actor: Membership,
  ): Promise<{ role: TenantRole }> {
    const tenant = await this.repository.lockTenant(tx, actor.tenantId);
    if (!tenant) throw new NotFoundException('Tenant not found');
    const membership = await this.repository.findActiveMembership(tx, actor.tenantId, actor.userId);
    if (!membership) throw new NotFoundException('Tenant not found');
    const role = asTenantRole(membership.role);
    if (role === 'member') throw new ForbiddenException('Requires the admin role');
    return { role };
  }

  /** Explains a no-op conditional write using the state observed under the tenant lock. */
  private async refuse(
    tx: DbExecutor,
    actor: Membership,
    operatorRole: TenantRole,
    targetUserId: string,
  ): Promise<never> {
    const target = await this.repository.findActiveMembership(tx, actor.tenantId, targetUserId);
    if (!target) throw new NotFoundException('Member not found');
    if (asTenantRole(target.role) === 'owner' && operatorRole !== 'owner') {
      // Callers who were never owners simply lack permission. Callers that were owners when
      // the request passed TenantGuard (actor.role) lost that role concurrently: if the
      // target is now the last owner, the last-owner invariant is what refused the write.
      if (actor.role !== 'owner') throw new ForbiddenException('Only owners can manage owners');
      const [row] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(memberships)
        .where(
          and(
            eq(memberships.tenantId, actor.tenantId),
            eq(memberships.status, 'active'),
            eq(memberships.role, 'owner'),
            ne(memberships.id, target.id),
          ),
        );
      if ((row?.count ?? 0) === 0) throw new ConflictException('Tenant must keep at least one owner');
      throw new ForbiddenException('Only owners can manage owners');
    }
    throw new ConflictException('Tenant must keep at least one owner');
  }
}