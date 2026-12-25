import { Module } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { AdminAccountsController } from './admin-accounts.controller.js';
import { AdminAuthController } from './admin-auth.controller.js';
import { AdminAuthGuard } from './admin-auth.guard.js';
import { AdminAuthService } from './admin-auth.service.js';
import { AdminJwtService } from './admin-jwt.service.js';
import { PlatformAdminRepository } from './platform-admin.repository.js';

@Module({
  controllers: [AdminAuthController, AdminAccountsController],
  providers: [
    AdminJwtService,
    AdminAuthGuard,
    AdminAuthService,
    PlatformAdminRepository,
    { provide: PasswordHasher, useFactory: () => new PasswordHasher() },
  ],
  exports: [AdminJwtService, AdminAuthGuard, PlatformAdminRepository],
})
export class PlatformAdminModule {}
