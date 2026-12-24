import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { TenantRole } from '@starter/contracts';

export const ROLE_RANK: Record<TenantRole, number> = { member: 1, admin: 2, owner: 3 };

export interface Membership {
  tenantId: string;
  userId: string;
  role: TenantRole;
}

/** Minimum tenant role for a route or controller; method-level overrides class-level. */
export const MinRole = Reflector.createDecorator<TenantRole>();

export const CurrentMembership = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Membership =>
    context.switchToHttp().getRequest<{ membership: Membership }>().membership,
);