import { ForbiddenException } from '@nestjs/common';
import type { Membership } from './membership.js';

/** Every tenant-scoped service call starts here: no tenantId, no query. */
export function requireTenantId(membership: Membership | null | undefined): string {
  if (!membership?.tenantId) {
    throw new ForbiddenException('Tenant context is required');
  }
  return membership.tenantId;
}