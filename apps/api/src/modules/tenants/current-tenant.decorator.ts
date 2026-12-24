import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthUser } from '@modules/tenant-auth/tenant-auth.types.js';

type TenantRequest = { user?: AuthUser };

export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined => {
    const request = context.switchToHttp().getRequest<TenantRequest>();
    return request.user?.tenantId;
  },
);
