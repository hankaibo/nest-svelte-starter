import { Module } from '@nestjs/common';
import { EntitlementsModule } from '@modules/entitlements/entitlements.module.js';
import { TenantsModule } from '@modules/tenants/tenants.module.js';
import { FileDeletedHandler } from './file-deleted.handler.js';
import { FilesMaintenanceService } from './files-maintenance.service.js';
import { FilesPublicController } from './files-public.controller.js';
import { FilesRepository } from './files.repository.js';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';

@Module({
  imports: [TenantsModule, EntitlementsModule],
  controllers: [FilesController, FilesPublicController],
  providers: [FilesRepository, FilesService, FileDeletedHandler, FilesMaintenanceService],
  exports: [FilesService],
})
export class FilesModule {}