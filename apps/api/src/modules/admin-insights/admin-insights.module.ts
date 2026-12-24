import { Module } from '@nestjs/common';
import { PlatformAdminModule } from '@modules/platform-admin/platform-admin.module.js';
import { AdminInsightsController } from './admin-insights.controller.js';
import { AdminInsightsRepository } from './admin-insights.repository.js';
import { AdminInsightsService } from './admin-insights.service.js';

@Module({
  imports: [PlatformAdminModule],
  controllers: [AdminInsightsController],
  providers: [AdminInsightsRepository, AdminInsightsService],
})
export class AdminInsightsModule {}
