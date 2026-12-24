import type { TenantAuthUser } from '@starter/contracts';

export type AuthUser = TenantAuthUser;

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
  }
}
