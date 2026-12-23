import { Policy } from '@nestjs/authorization';
import type { AuthUser } from '@modules/users/user.types.js';

const isAdmin = (user: AuthUser | null): boolean => user?.roles.includes('admin') === true;

@Policy()
export class AdminPolicy {
  manageUsers(user: AuthUser | null): boolean {
    return isAdmin(user);
  }

  updateUserRoles(user: AuthUser | null): boolean {
    return isAdmin(user);
  }

  setUserStatus(user: AuthUser | null): boolean {
    return isAdmin(user);
  }
}
