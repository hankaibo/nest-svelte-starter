import { Module } from '@nestjs/common';
import { PlatformAdminModule } from '@modules/platform-admin/platform-admin.module.js';
import { TenantsModule } from '@modules/tenants/tenants.module.js';
import { AdminEntitlementsService } from './admin-entitlements.service.js';
import { EntitlementService } from './entitlement.service.js';
import { EntitlementsRepository } from './entitlements.repository.js';
import { AdminEntitlementsController, EntitlementsController } from './entitlements.controller.js';

@Module({
  imports: [TenantsModule, PlatformAdminModule],
  controllers: [EntitlementsController, AdminEntitlementsController],
  providers: [EntitlementsRepository, EntitlementService, AdminEntitlementsService],
  exports: [EntitlementService],
})
export class EntitlementsModule {}