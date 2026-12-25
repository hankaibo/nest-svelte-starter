import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type {
  Plan,
  ReplaceQuotaOverridesInput,
  Tenant,
  TenantEntitlements,
  TenantUsage,
  UpdateTenantPlanInput,
} from '@starter/contracts';
import { replaceQuotaOverridesSchema, updateTenantPlanSchema } from '@starter/contracts';
import type { PlatformAdminRow } from '@core/database/schema/index.js';
import { AdminAuthGuard } from '@modules/platform-admin/admin-auth.guard.js';
import { AdminCurrentUser } from '@modules/platform-admin/admin-current-user.decorator.js';
import { CurrentMembership, type Membership } from '@modules/tenants/membership.js';
import { TenantGuard } from '@modules/tenants/tenant.guard.js';
import { TenantPolicy } from '@modules/tenants/tenant-policy.js';
import { zBody } from '@shared/zod-validation.pipe.js';
import { ApiZodBody } from '@shared/zod-openapi.js';
import { AdminEntitlementsService } from './admin-entitlements.service.js';
import { EntitlementService } from './entitlement.service.js';

@ApiTags('entitlements')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)
@Can(TenantPolicy, 'signedIn')
@Controller('tenants/:tenantId/usage')
export class EntitlementsController {
  constructor(private readonly entitlementService: EntitlementService) {}

  @Get()
  @ApiOperation({ summary: 'Current plan limits and this month usage of the tenant' })
  usage(@CurrentMembership() membership: Membership): Promise<TenantUsage> {
    return this.entitlementService.getUsage(membership.tenantId);
  }
}

@ApiTags('admin-entitlements')
@ApiBearerAuth()
@UseGuards(AdminAuthGuard)
@Controller('admin')
export class AdminEntitlementsController {
  constructor(private readonly adminEntitlementsService: AdminEntitlementsService) {}

  @Get('plans')
  @ApiOperation({ summary: 'List plans and their limits' })
  listPlans(): Promise<Plan[]> {
    return this.adminEntitlementsService.listPlans();
  }

  @Get('tenants/:id/entitlements')
  @ApiOperation({ summary: 'Effective limits of a tenant (plan plus active overrides)' })
  getEntitlements(@Param('id', ParseUUIDPipe) id: string): Promise<TenantEntitlements> {
    return this.adminEntitlementsService.getEntitlements(id);
  }

  @Put('tenants/:id/plan')
  @ApiOperation({ summary: 'Change the tenant plan (downgrade keeps existing data)' })
  @ApiZodBody(updateTenantPlanSchema)
  setPlan(
    @AdminCurrentUser() admin: PlatformAdminRow,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zBody(updateTenantPlanSchema)) body: UpdateTenantPlanInput,
  ): Promise<Tenant> {
    return this.adminEntitlementsService.setPlan(admin.id, id, body);
  }

  @Put('tenants/:id/quota-overrides')
  @ApiOperation({ summary: 'Replace the tenant quota overrides' })
  @ApiZodBody(replaceQuotaOverridesSchema)
  replaceOverrides(
    @AdminCurrentUser() admin: PlatformAdminRow,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zBody(replaceQuotaOverridesSchema)) body: ReplaceQuotaOverridesInput,
  ): Promise<TenantEntitlements> {
    return this.adminEntitlementsService.replaceOverrides(admin.id, id, body);
  }

  @Get('tenants/:id/usage')
  @ApiOperation({ summary: 'Storage and monthly AI usage of a tenant' })
  getUsage(@Param('id', ParseUUIDPipe) id: string): Promise<TenantUsage> {
    return this.adminEntitlementsService.getUsage(id);
  }
}