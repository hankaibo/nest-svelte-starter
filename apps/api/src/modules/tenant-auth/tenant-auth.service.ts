import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthenticationError, TokenService } from '@nestjs/authentication';
import type { AppleSignInInput, AppleSignInResponse, TokenPair } from '@starter/contracts';
import { TENANT_ROLE_VALUES, type TenantRole } from '@starter/contracts';
import type { MembershipRow, TenantRow, UserRow } from '@core/database/schema/index.js';
import { FilesService } from '@modules/files/files.service.js';
import { AppleIdTokenVerifier } from './apple-id-token.verifier.js';
import { TenantAuthRepository } from './tenant-auth.repository.js';
import type { AuthUser } from './tenant-auth.types.js';

export const toTenantAuthUser = (
  user: UserRow,
  tenant: TenantRow,
  membership: MembershipRow,
  filesService: FilesService,
): AuthUser => ({
  id: user.id,
  displayName: user.displayName ?? null,
  tenantId: tenant.id,
  role: TENANT_ROLE_VALUES.includes(membership.role as TenantRole)
    ? (membership.role as TenantRole)
    : 'member',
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
    const context = await this.repository.findOrCreateAppleUser({
      sub: identity.sub,
      email: identity.email,
      displayName: input.displayName,
    });
    if (!context) {
      throw new UnauthorizedException('Account is disabled');
    }

    const pair = await this.tokenService.issue(context.user.id, {
      claims: { tenantId: context.tenant.id, role: context.membership.role },
      method: 'apple',
    });
    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      user: toTenantAuthUser(context.user, context.tenant, context.membership, this.filesService),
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
