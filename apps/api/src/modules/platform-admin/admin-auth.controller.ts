import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  adminChangePasswordSchema,
  adminSignInSchema,
  type AdminChangePasswordInput,
  type AdminSignInInput,
  type AdminToken,
  type AdminUser,
} from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';
import { ApiZodBody } from '@shared/zod-openapi.js';
import type { PlatformAdminRow } from '@core/database/schema/index.js';
import { AdminAuthGuard } from './admin-auth.guard.js';
import { AdminAuthService, toAdminUser } from './admin-auth.service.js';
import { AdminCurrentUser } from './admin-current-user.decorator.js';
import { adminSignInPipe } from './dto/admin-sign-in.dto.js';

@ApiTags('admin-auth')
@Controller('admin/auth')
export class AdminAuthController {
  constructor(private readonly adminAuthService: AdminAuthService) {}

  @Post('sign-in')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Sign in as a platform admin' })
  @ApiZodBody(adminSignInSchema)
  signIn(@Body(adminSignInPipe) body: AdminSignInInput): Promise<AdminToken> {
    return this.adminAuthService.signIn(body);
  }

  @Get('me')
  @UseGuards(AdminAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Read the current platform admin' })
  me(@AdminCurrentUser() admin: PlatformAdminRow): AdminUser {
    return toAdminUser(admin);
  }

  @Post('change-password')
  @UseGuards(AdminAuthGuard)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change the current admin password and rotate the access token' })
  @ApiZodBody(adminChangePasswordSchema)
  changePassword(
    @AdminCurrentUser() admin: PlatformAdminRow,
    @Body(zBody(adminChangePasswordSchema)) body: AdminChangePasswordInput,
  ): Promise<AdminToken> {
    return this.adminAuthService.changePassword(admin.id, body);
  }
}
