import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { PlatformAdminRow } from '@core/database/schema/index.js';
import type { AdminRequest } from './admin-auth.guard.js';

export const AdminCurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): PlatformAdminRow => {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    if (!request.admin) {
      throw new Error('AdminAuthGuard did not attach request.admin');
    }
    return request.admin;
  },
);
