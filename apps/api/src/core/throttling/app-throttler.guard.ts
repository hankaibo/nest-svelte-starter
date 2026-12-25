import { Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { AdminJwtService } from '@modules/platform-admin/admin-jwt.service.js';
import { PlatformAdminRepository } from '@modules/platform-admin/platform-admin.repository.js';

/**
 * Default IP tracking, except authenticated `/admin/*` requests are tracked by admin id.
 * Multiple admins behind one corporate NAT therefore get independent budgets, and one admin
 * cannot exhaust another's quota.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    private readonly adminJwtService: AdminJwtService,
    private readonly platformAdminRepository: PlatformAdminRepository,
  ) {
    super(options, storageService, reflector);
  }

  protected async getTracker(req: Record<string, any>): Promise<string> {
    const rawPath = req.path ?? req.url ?? req.originalUrl;
    const path = typeof rawPath === 'string' ? rawPath.split('?')[0]! : '';
    if (!path.includes('/admin')) {
      return super.getTracker(req);
    }
    const header = req.headers?.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      return super.getTracker(req);
    }
    const token = header.slice(7).trim();
    if (!token) return super.getTracker(req);
    try {
      const identity = await this.adminJwtService.verify(token);
      const admin = await this.platformAdminRepository.findById(identity.id);
      if (admin && !admin.disabledAt && admin.tokenVersion === identity.tokenVersion) {
        // Reuse the verified row in AdminAuthGuard so each admin request verifies and queries
        // once instead of twice. Only guards can populate `request.admin`.
        (req as { admin?: unknown }).admin = admin;
        return `admin:${admin.id}`;
      }
    } catch {
      // Invalid/expired token falls back to IP; AdminAuthGuard will reject it with 401.
    }
    return super.getTracker(req);
  }
}
