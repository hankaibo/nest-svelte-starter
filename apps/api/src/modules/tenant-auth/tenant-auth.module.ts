import { Module } from '@nestjs/common';
import { JwksClient } from '@nestjs/authentication';
import { FilesModule } from '@modules/files/files.module.js';
import { UsersModule } from '@modules/users/users.module.js';
import { TenantsModule } from '@modules/tenants/tenants.module.js';
import { AppleIdTokenVerifier } from './apple-id-token.verifier.js';
import { DrizzleRefreshTokenStore } from './drizzle-refresh-token.store.js';
import { TenantAuthController } from './tenant-auth.controller.js';
import { TenantAuthRepository } from './tenant-auth.repository.js';
import { TenantAuthService } from './tenant-auth.service.js';
import { TenantJwtProvider } from './tenant-jwt.provider.js';
import './tenant-auth.types.js';

@Module({
  imports: [FilesModule, UsersModule, TenantsModule],
  controllers: [TenantAuthController],
  providers: [
    { provide: JwksClient, useFactory: () => new JwksClient('https://appleid.apple.com/auth/keys') },
    AppleIdTokenVerifier,
    DrizzleRefreshTokenStore,
    TenantAuthRepository,
    TenantAuthService,
    TenantJwtProvider,
  ],
  exports: [AppleIdTokenVerifier, TenantJwtProvider],
})
export class TenantAuthModule {}
