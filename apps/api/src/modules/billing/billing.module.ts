import { Module } from '@nestjs/common';
import { PlatformAdminModule } from '@modules/platform-admin/platform-admin.module.js';
import { TenantsModule } from '@modules/tenants/tenants.module.js';
import { AppleJwsVerifier } from './apple-jws.verifier.js';
import { AppleServerApiClient } from './apple-server-api.client.js';
import {
  AdminBillingController,
  BillingCatalogController,
  BillingController,
  BillingWebhookController,
} from './billing.controller.js';
import { BillingNotificationsService } from './billing-notifications.service.js';
import { BillingReconciliationService } from './billing-reconciliation.service.js';
import { BillingRepository } from './billing.repository.js';
import { BillingService } from './billing.service.js';

@Module({
  imports: [TenantsModule, PlatformAdminModule],
  controllers: [
    BillingController,
    BillingCatalogController,
    BillingWebhookController,
    AdminBillingController,
  ],
  providers: [
    BillingRepository,
    AppleJwsVerifier,
    AppleServerApiClient,
    BillingService,
    BillingNotificationsService,
    BillingReconciliationService,
  ],
  exports: [BillingService],
})
export class BillingModule {}
