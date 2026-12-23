import { Policy } from '@nestjs/authorization';
import type { AuthUser } from '@modules/users/user.types.js';

@Policy()
export class AccountPolicy {
  signedIn(user: AuthUser | null): boolean {
    return user !== null;
  }
}
