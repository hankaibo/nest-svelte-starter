import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AdminSignInInput, AdminToken, AdminUser } from '@starter/contracts';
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
}
