import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { memberships, tenants } from '@core/database/schema/index.js';
import { TENANT_ROLE_VALUES, type TenantRole } from '@starter/contracts';
import type { AuthUser } from '@modules/tenant-auth/tenant-auth.types.js';
import { MinRole, ROLE_RANK, type Membership } from './membership.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface TenantRequest {
  params?: { tenantId?: string };
  user?: AuthUser;
  membership?: Membership;
}

const asTenantRole = (value: string): TenantRole =>
  TENANT_ROLE_VALUES.includes(value as TenantRole) ? (value as TenantRole) : 'member';

/**
 * Resolves the tenant membership for `/tenants/:tenantId/...` routes.
 * Must run after AuthenticationGuard and before AuthorizationGuard, which reads the
 * enriched `request.user` (tenantId, role) through TenantPolicy.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<TenantRequest>();
    const tenantId = request.params?.tenantId;
    // The guard runs before pipes, so validate the UUID here instead of letting Postgres throw.
    if (typeof tenantId !== 'string' || !UUID_RE.test(tenantId)) {
      throw new NotFoundException('Tenant not found');
    }

    const user = request.user;
    if (!user) {
      throw new ForbiddenException('Tenant context is required');
    }

    const [row] = await this.db
      .select({ role: memberships.role })
      .from(memberships)
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .where(
        and(
          eq(memberships.tenantId, tenantId),
          eq(memberships.userId, user.id),
          eq(memberships.status, 'active'),
          eq(tenants.status, 'active'),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException('Tenant not found');
    }

    const role = asTenantRole(row.role);
    const required = this.reflector.getAllAndOverride(MinRole, [context.getHandler(), context.getClass()]) ?? 'member';
    if (ROLE_RANK[role] < ROLE_RANK[required]) {
      throw new ForbiddenException(`Requires the ${required} role`);
    }

    request.membership = { tenantId, userId: user.id, role };
    request.user = { ...user, tenantId, role };
    return true;
  }
}