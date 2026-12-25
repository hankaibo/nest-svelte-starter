import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  adminCreateSchema,
  adminResetPasswordSchema,
  adminStatusSchema,
  type AdminCreateInput,
  type AdminResetPasswordInput,
  type AdminStatusInput,
  type AdminUser,
} from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';
import type { PlatformAdminRow } from '@core/database/schema/index.js';
import { AdminAuthGuard } from './admin-auth.guard.js';
import { AdminAuthService } from './admin-auth.service.js';
import { AdminSuperAdminGuard } from './admin-superadmin.guard.js';
import { AdminCurrentUser } from './admin-current-user.decorator.js';

@ApiTags('admin-accounts')
@ApiBearerAuth()
@UseGuards(AdminAuthGuard, AdminSuperAdminGuard)
@Throttle({ default: { ttl: 60_000, limit: 60 } })
@Controller('admin/admins')
export class AdminAccountsController {
  constructor(private readonly adminAuthService: AdminAuthService) {}

  @Get()
  @ApiOperation({ summary: 'List platform admins (superadmin only)' })
  list(@AdminCurrentUser() actor: PlatformAdminRow): Promise<AdminUser[]> {
    return this.adminAuthService.listAdmins(actor.id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a platform admin (superadmin only; strong password required)' })
  create(
    @AdminCurrentUser() actor: PlatformAdminRow,
    @Body(zBody(adminCreateSchema)) body: AdminCreateInput,
  ): Promise<AdminUser> {
    return this.adminAuthService.createAdmin(actor.id, body);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Enable or disable a platform admin; disabling revokes existing JWTs' })
  setStatus(
    @AdminCurrentUser() actor: PlatformAdminRow,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zBody(adminStatusSchema)) body: AdminStatusInput,
  ): Promise<AdminUser> {
    return this.adminAuthService.setAdminStatus(actor.id, id, body.disabled);
  }

  @Post(':id/reset-password')
  @ApiOperation({ summary: 'Reset another admin password (superadmin only); existing JWTs are revoked' })
  resetPassword(
    @AdminCurrentUser() actor: PlatformAdminRow,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zBody(adminResetPasswordSchema)) body: AdminResetPasswordInput,
  ): Promise<AdminUser> {
    return this.adminAuthService.resetPassword(actor.id, id, body);
  }
}
