import { Module } from '@nestjs/common';
import { TenantsModule } from '@modules/tenants/tenants.module.js';
import { SampleEventsHandler } from './sample-events.handler.js';
import { SampleController } from './sample.controller.js';
import { SampleRepository } from './sample.repository.js';
import { SampleService } from './sample.service.js';

@Module({
  imports: [TenantsModule],
  controllers: [SampleController],
  providers: [SampleRepository, SampleService, SampleEventsHandler],
})
export class SampleModule {}
