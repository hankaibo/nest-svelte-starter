import type { AuthUser } from '@modules/users/user.types.js';

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
  }
}
