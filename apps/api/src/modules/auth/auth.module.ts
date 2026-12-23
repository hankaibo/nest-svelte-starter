import { Module } from '@nestjs/common';
import { UsersModule } from '@modules/users/users.module.js';
import './auth.types.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AppEmailVerificationHandler } from './handlers/email-verification.handler.js';
import { AppMagicLinkHandler } from './handlers/magic-link.handler.js';
import { AppPasswordResetHandler } from './handlers/password-reset.handler.js';
import { AccountPolicy } from './policies/account.policy.js';
import { JwtAuthProvider } from './providers/jwt-auth.provider.js';
import { SessionAuthProvider } from './providers/session-auth.provider.js';
import { SessionsController } from './sessions.controller.js';
import { DrizzleAuthenticationStore } from './store/drizzle-authentication.store.js';

@Module({
  imports: [UsersModule],
  controllers: [AuthController, SessionsController],
  providers: [
    AuthService,
    DrizzleAuthenticationStore,
    SessionAuthProvider,
    JwtAuthProvider,
    AppEmailVerificationHandler,
    AppPasswordResetHandler,
    AppMagicLinkHandler,
    AccountPolicy,
  ],
  exports: [AuthService],
})
export class AuthModule {}
