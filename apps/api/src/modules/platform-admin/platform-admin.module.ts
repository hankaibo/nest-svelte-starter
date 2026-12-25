import { Module } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { AdminAccountsController } from './admin-accounts.controller.js';
import { AdminAuthController } from './admin-auth.controller.js';
import { AdminAuthGuard } from './admin-auth.guard.js';
import { AdminAuthService } from './admin-auth.service.js';
import { AdminJwtService } from './admin-jwt.service.js';
import { AdminSuperAdminGuard } from './admin-superadmin.guard.js';
import { PlatformAdminRepository } from './platform-admin.repository.js';

@Module({
  controllers: [AdminAuthController, AdminAccountsController],
  providers: [
    AdminJwtService,
    AdminAuthGuard,
    AdminSuperAdminGuard,
    AdminAuthService,
    PlatformAdminRepository,
    { provide: PasswordHasher, useFactory: () => new PasswordHasher() },
  ],
  exports: [AdminJwtService, AdminAuthGuard, AdminSuperAdminGuard, PlatformAdminRepository],
})
export class PlatformAdminModule {}
