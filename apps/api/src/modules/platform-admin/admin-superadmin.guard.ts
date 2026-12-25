import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AdminRequest } from './admin-auth.guard.js';

/** Must run after `AdminAuthGuard`; restricts a controller to active superadmins. */
@Injectable()
export class AdminSuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    if (!request.admin || request.admin.disabledAt || request.admin.role !== 'superadmin') {
      throw new ForbiddenException({
        statusCode: 403,
        message: 'Requires the superadmin role',
        code: 'ADMIN_FORBIDDEN',
      });
    }
    return true;
  }
}
