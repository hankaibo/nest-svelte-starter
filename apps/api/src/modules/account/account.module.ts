import { Module } from '@nestjs/common';
import { AiInfraModule } from '@modules/ai/ai-infra.module.js';
import { EntitlementsModule } from '@modules/entitlements/entitlements.module.js';
import { AccountController } from './account.controller.js';
import { AccountRepository } from './account.repository.js';
import { AccountService } from './account.service.js';
import { AccountExportRegistry } from './account-export.registry.js';
import { AppleRevocationRetryHandler } from './apple-revocation-retry.handler.js';
import { AppleTokenRevoker } from './apple-token.revoker.js';

@Module({
  imports: [EntitlementsModule, AiInfraModule],
  controllers: [AccountController],
  providers: [
    AccountRepository,
    AccountService,
    AppleTokenRevoker,
    AppleRevocationRetryHandler,
    AccountExportRegistry,
  ],
  exports: [AccountExportRegistry],
})
export class AccountModule {}
