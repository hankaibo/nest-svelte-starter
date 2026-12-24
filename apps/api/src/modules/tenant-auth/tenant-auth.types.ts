import type { TenantAuthUser, TenantRole } from '@starter/contracts';

/** Identity fields every signed-in request carries (no tenant context). */
export type SessionUser = TenantAuthUser;

/** Session user enriched by TenantGuard with the membership resolved for /tenants/:tenantId/... routes. */
export type AuthUser = SessionUser & { tenantId?: string; role?: TenantRole };

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: SessionUser;
  }
}