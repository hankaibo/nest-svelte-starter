import { Module } from '@nestjs/common';
import { EntitlementsModule } from '@modules/entitlements/entitlements.module.js';
import { AccountController } from './account.controller.js';
import { AccountRepository } from './account.repository.js';
import { AccountService } from './account.service.js';
import { AppleTokenRevoker } from './apple-token.revoker.js';

@Module({
  imports: [EntitlementsModule],
  controllers: [AccountController],
  providers: [AccountRepository, AccountService, AppleTokenRevoker],
})
export class AccountModule {}
