import { Body, Controller, Get, HttpCode, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthenticationGuard, CurrentUser, Public } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  appleSignInSchema,
  refreshTokenSchema,
  updateTenantProfileSchema,
  type AppleSignInInput,
  type AppleSignInResponse,
  type RefreshTokenInput,
  type TokenPair,
  type UpdateTenantProfileInput,
} from '@starter/contracts';
import { ApiZodBody } from '@shared/zod-openapi.js';
import { TenantPolicy } from '@modules/tenants/tenant-policy.js';
import { UsersRepository } from '@modules/users/users.repository.js';
import {
  appleSignInPipe,
  refreshTokenPipe,
  updateTenantProfilePipe,
} from './dto/apple-sign-in.dto.js';
import { TenantAuthService } from './tenant-auth.service.js';
import type { SessionUser } from './tenant-auth.types.js';

@ApiTags('tenant-auth')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('tenant/auth')
export class TenantAuthController {
  constructor(
    private readonly tenantAuthService: TenantAuthService,
    private readonly usersRepository: UsersRepository,
  ) {}

  @Post('apple')
  @Public()
  @Can.Anyone()
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Sign in with an Apple identity token' })
  @ApiZodBody(appleSignInSchema)
  appleSignIn(@Body(appleSignInPipe) body: AppleSignInInput): Promise<AppleSignInResponse> {
    return this.tenantAuthService.appleSignIn(body);
  }

  @Post('token/refresh')
  @Public()
  @Can.Anyone()
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: 'Rotate a refresh token for a new access/refresh pair' })
  @ApiZodBody(refreshTokenSchema)
  refresh(@Body(refreshTokenPipe) body: RefreshTokenInput): Promise<TokenPair> {
    return this.tenantAuthService.refresh(body.refreshToken);
  }

  @Post('token/revoke')
  @Public()
  @Can.Anyone()
  @HttpCode(200)
  @ApiOperation({ summary: 'Revoke the refresh-token family holding this token' })
  @ApiZodBody(refreshTokenSchema)
  revoke(@Body(refreshTokenPipe) body: RefreshTokenInput): Promise<{ revoked: boolean }> {
    return this.tenantAuthService.revoke(body.refreshToken);
  }

  @Get('me')
  @Can(TenantPolicy, 'signedIn')
  @ApiOperation({ summary: 'Read the current tenant user' })
  me(@CurrentUser() user: SessionUser): SessionUser {
    return user;
  }

  @Patch('me')
  @Can(TenantPolicy, 'signedIn')
  @ApiOperation({ summary: 'Update the current tenant user profile' })
  @ApiZodBody(updateTenantProfileSchema)
  async updateMe(
    @CurrentUser() user: SessionUser,
    @Body(updateTenantProfilePipe) body: UpdateTenantProfileInput,
  ): Promise<SessionUser> {
    const updated = await this.usersRepository.updateDisplayName(user.id, body.displayName ?? null);
    return updated ?? user;
  }
}
