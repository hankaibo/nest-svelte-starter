import { Module } from '@nestjs/common';
import { HealthModule } from '@core/health/health.module.js';
import { PlatformAdminModule } from '@modules/platform-admin/platform-admin.module.js';
import { AdminManagementController } from './admin-management.controller.js';
import { AdminManagementRepository } from './admin-management.repository.js';
import { AdminManagementService } from './admin-management.service.js';

@Module({
  imports: [HealthModule, PlatformAdminModule],
  controllers: [AdminManagementController],
  providers: [AdminManagementRepository, AdminManagementService],
})
export class AdminManagementModule {}
