import { Module } from '@nestjs/common';
import { AccountModule } from '@modules/account/account.module.js';
import { SyncModule } from '@modules/sync/sync.module.js';
import { TenantsModule } from '@modules/tenants/tenants.module.js';
import { SampleEventsHandler } from './sample-events.handler.js';
import { SampleExportContributor } from './sample-export.contributor.js';
import { SampleSyncHandler } from './sample-sync.handler.js';
import { SampleController } from './sample.controller.js';
import { SampleRepository } from './sample.repository.js';
import { SampleService } from './sample.service.js';

@Module({
  imports: [TenantsModule, AccountModule, SyncModule],
  controllers: [SampleController],
  providers: [SampleRepository, SampleService, SampleEventsHandler, SampleExportContributor, SampleSyncHandler],
})
export class SampleModule {}
