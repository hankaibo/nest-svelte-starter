import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { PlatformAdminRow } from '@core/database/schema/index.js';
import { AdminJwtService } from './admin-jwt.service.js';
import { PlatformAdminRepository } from './platform-admin.repository.js';

export type AdminRequest = Request & { admin?: PlatformAdminRow };

@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(
    private readonly adminJwtService: AdminJwtService,
    private readonly platformAdminRepository: PlatformAdminRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    // AppThrottlerGuard may have already verified the JWT and loaded the active admin row.
    if (request.admin) return true;
    const header = request.headers.authorization;
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) {
      throw new UnauthorizedException();
    }

    let identity;
    try {
      identity = await this.adminJwtService.verify(token);
    } catch {
      throw new UnauthorizedException();
    }

    const admin = await this.platformAdminRepository.findById(identity.id);
    if (!admin || admin.disabledAt || admin.tokenVersion !== identity.tokenVersion) {
      throw new UnauthorizedException();
    }
    request.admin = admin;
    return true;
  }
}
