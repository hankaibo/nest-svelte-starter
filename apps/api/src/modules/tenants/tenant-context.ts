import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '@modules/tenant-auth/tenant-auth.types.js';

/** Every tenant-scoped service call starts here: no tenantId, no query. */
export function requireTenantId(user: AuthUser | null | undefined): string {
  if (!user?.tenantId) {
    throw new ForbiddenException('Tenant context is required');
  }
  return user.tenantId;
}
