import { Module } from '@nestjs/common';
import { TenantsModule } from '@modules/tenants/tenants.module.js';
import { AuditController } from './audit.controller.js';
import { AuditRepository } from './audit.repository.js';

@Module({
  imports: [TenantsModule],
  controllers: [AuditController],
  providers: [AuditRepository],
})
export class AuditModule {}