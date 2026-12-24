import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthenticationError, TokenService } from '@nestjs/authentication';
import type { AppleSignInInput, AppleSignInResponse, TokenPair } from '@starter/contracts';
import type { UserRow } from '@core/database/schema/index.js';
import { FilesService } from '@modules/files/files.service.js';
import { AppleIdTokenVerifier } from './apple-id-token.verifier.js';
import { TenantAuthRepository } from './tenant-auth.repository.js';
import type { SessionUser } from './tenant-auth.types.js';

export const toSessionUser = (user: UserRow, filesService: FilesService): SessionUser => ({
  id: user.id,
  displayName: user.displayName ?? null,
  avatarKey: user.avatarKey ?? null,
  avatarUrl: user.avatarKey ? filesService.publicUrl(user.avatarKey) : null,
  createdAt: user.createdAt.toISOString(),
});

@Injectable()
export class TenantAuthService {
  constructor(
    private readonly appleVerifier: AppleIdTokenVerifier,
    private readonly repository: TenantAuthRepository,
    private readonly tokenService: TokenService,
    private readonly filesService: FilesService,
  ) {}

  async appleSignIn(input: AppleSignInInput): Promise<AppleSignInResponse> {
    const identity = await this.appleVerifier.verify(input.identityToken);
    const user = await this.repository.findOrCreateAppleUser({
      sub: identity.sub,
      email: identity.email,
      displayName: input.displayName,
    });
    if (!user) {
      throw new UnauthorizedException('Account is disabled');
    }

    const pair = await this.tokenService.issue(user.id, { method: 'apple' });
    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      user: toSessionUser(user, this.filesService),
    };
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    try {
      return await this.tokenService.refresh(refreshToken);
    } catch (error) {
      if (error instanceof AuthenticationError || error instanceof UnauthorizedException) {
        throw new UnauthorizedException('Invalid refresh token');
      }
      throw error;
    }
  }

  async revoke(refreshToken: string): Promise<{ revoked: boolean }> {
    return { revoked: await this.tokenService.revoke(refreshToken) };
  }
}