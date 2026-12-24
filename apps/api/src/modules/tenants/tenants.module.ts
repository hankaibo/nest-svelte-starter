import { Module } from '@nestjs/common';
import { MembersController } from './members.controller.js';
import { MembersService } from './members.service.js';
import { TenantGuard } from './tenant.guard.js';
import { TenantPolicy } from './tenant-policy.js';
import { TenantsController } from './tenants.controller.js';
import { TenantsRepository } from './tenants.repository.js';
import { TenantsService } from './tenants.service.js';

@Module({
  controllers: [TenantsController, MembersController],
  providers: [TenantPolicy, TenantGuard, TenantsRepository, TenantsService, MembersService],
  exports: [TenantPolicy, TenantGuard],
})
export class TenantsModule {}