import { Injectable } from '@nestjs/common';
import { Policy } from '@nestjs/authorization';
import type { AuthUser } from '@modules/tenant-auth/tenant-auth.types.js';

@Policy()
@Injectable()
export class TenantPolicy {
  signedIn(user: AuthUser | null): boolean {
    return user !== null;
  }

  manageMembers(user: AuthUser | null): boolean {
    return user !== null && (user.role === 'owner' || user.role === 'admin');
  }
}
