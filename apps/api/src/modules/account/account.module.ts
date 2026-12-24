import { Module } from '@nestjs/common';
import { EntitlementsModule } from '@modules/entitlements/entitlements.module.js';
import { AccountController } from './account.controller.js';
import { AccountRepository } from './account.repository.js';
import { AccountService } from './account.service.js';
import { AccountExportRegistry } from './account-export.registry.js';
import { AppleTokenRevoker } from './apple-token.revoker.js';

@Module({
  imports: [EntitlementsModule],
  controllers: [AccountController],
  providers: [AccountRepository, AccountService, AppleTokenRevoker, AccountExportRegistry],
  exports: [AccountExportRegistry],
})
export class AccountModule {}
