import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AccountExportRegistry } from '@modules/account/account-export.registry.js';
import { SampleRepository } from './sample.repository.js';

/** Contributes `business.sampleItems` to `GET /users/me/export`. */
@Injectable()
export class SampleExportContributor implements OnModuleInit {
  constructor(
    private readonly registry: AccountExportRegistry,
    private readonly repository: SampleRepository,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      key: 'sampleItems',
      exportTenant: async (context) =>
        (await this.repository.exportAll(context.tenantId)).map((item) => ({
          id: item.id,
          title: item.title,
          content: item.content ?? null,
          createdAt: item.createdAt.toISOString(),
          updatedAt: item.updatedAt.toISOString(),
        })),
    });
  }
}
