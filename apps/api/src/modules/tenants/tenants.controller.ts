import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthenticationGuard, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createTenantSchema,
  updateTenantSchema,
  type CreateTenantInput,
  type MyTenant,
  type Tenant,
  type UpdateTenantInput,
} from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';
import { ApiZodBody } from '@shared/zod-openapi.js';
import type { SessionUser } from '@modules/tenant-auth/tenant-auth.types.js';
import { CurrentMembership, MinRole, type Membership } from './membership.js';
import { TenantGuard } from './tenant.guard.js';
import { TenantPolicy } from './tenant-policy.js';
import { TenantsService } from './tenants.service.js';

@ApiTags('tenants')
@ApiBearerAuth()
@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Get()
  @UseGuards(AuthenticationGuard, AuthorizationGuard)
  @Can(TenantPolicy, 'signedIn')
  @ApiOperation({ summary: 'List active tenants the caller belongs to' })
  listMine(@CurrentUser() user: SessionUser): Promise<MyTenant[]> {
    return this.tenantsService.listMine(user.id);
  }

  @Post()
  @UseGuards(AuthenticationGuard, AuthorizationGuard)
  @Can(TenantPolicy, 'signedIn')
  @ApiOperation({ summary: 'Create a tenant; the caller becomes its first owner' })
  @ApiZodBody(createTenantSchema)
  create(
    @CurrentUser() user: SessionUser,
    @Body(zBody(createTenantSchema)) dto: CreateTenantInput,
  ): Promise<MyTenant> {
    return this.tenantsService.create(user.id, dto);
  }

  @Post('personal')
  @UseGuards(AuthenticationGuard, AuthorizationGuard)
  @Can(TenantPolicy, 'signedIn')
  @ApiOperation({ summary: 'Get or create the caller\'s personal tenant (idempotent)' })
  ensurePersonal(@CurrentUser() user: SessionUser): Promise<MyTenant> {
    return this.tenantsService.ensurePersonal(user.id);
  }

  @Patch(':tenantId')
  @UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)
  @MinRole('owner')
  @Can(TenantPolicy, 'signedIn')
  @ApiOperation({ summary: 'Rename a tenant (owner only)' })
  @ApiZodBody(updateTenantSchema)
  rename(
    @CurrentMembership() membership: Membership,
    @Param('tenantId', ParseUUIDPipe) _tenantId: string,
    @Body(zBody(updateTenantSchema)) dto: UpdateTenantInput,
  ): Promise<Tenant> {
    return this.tenantsService.rename(membership, dto);
  }
}