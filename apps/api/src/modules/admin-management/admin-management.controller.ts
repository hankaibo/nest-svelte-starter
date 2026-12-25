import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  setTenantStatusSchema,
  setTenantUserStatusSchema,
  type AdminQuery,
  type AdminTenantDetail,
  type AdminUserDetail,
  type SetTenantStatusInput,
  type SetTenantUserStatusInput,
  type Tenant,
} from '@starter/contracts';
import { ApiZodBody } from '@shared/zod-openapi.js';
import { HealthService } from '@core/health/health.service.js';
import { AdminAuthGuard } from '@modules/platform-admin/admin-auth.guard.js';
import { AdminManagementService } from './admin-management.service.js';
import {
  adminQueryPipe,
  setTenantStatusPipe,
  setTenantUserStatusPipe,
} from './dto/admin-management.dto.js';

@ApiTags('admin-management')
@ApiBearerAuth()
@UseGuards(AdminAuthGuard)
@Throttle({ default: { ttl: 60_000, limit: 60 } })
@Controller('admin')
export class AdminManagementController {
  constructor(
    private readonly adminManagementService: AdminManagementService,
    private readonly healthService: HealthService,
  ) {}

  @Get('health')
  @ApiOperation({ summary: 'Platform health probe (admin domain)' })
  health() {
    return this.healthService.check();
  }

  @Get('tenants')
  @ApiOperation({ summary: 'List tenants (paginated, optional search)' })
  listTenants(@Query(adminQueryPipe) query: AdminQuery) {
    return this.adminManagementService.listTenants(query);
  }

  @Get('tenants/:id')
  @ApiOperation({ summary: 'Read a tenant and its members' })
  getTenant(@Param('id', ParseUUIDPipe) id: string): Promise<AdminTenantDetail> {
    return this.adminManagementService.getTenant(id);
  }

  @Patch('tenants/:id/status')
  @ApiOperation({ summary: 'Enable or disable a tenant (disabling revokes member refresh tokens)' })
  @ApiZodBody(setTenantStatusSchema)
  setTenantStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(setTenantStatusPipe) body: SetTenantStatusInput,
  ): Promise<Tenant> {
    return this.adminManagementService.setTenantStatus(id, body);
  }

  @Get('users')
  @ApiOperation({ summary: 'List tenant users (paginated, optional search)' })
  listUsers(@Query(adminQueryPipe) query: AdminQuery) {
    return this.adminManagementService.listUsers(query);
  }

  @Get('users/:id')
  @ApiOperation({ summary: 'Read a tenant user with identity and membership' })
  getUser(@Param('id', ParseUUIDPipe) id: string): Promise<AdminUserDetail> {
    return this.adminManagementService.getUser(id);
  }

  @Patch('users/:id/status')
  @ApiOperation({ summary: 'Enable or disable a tenant user (disabling revokes refresh tokens)' })
  @ApiZodBody(setTenantUserStatusSchema)
  setUserStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(setTenantUserStatusPipe) body: SetTenantUserStatusInput,
  ): Promise<{ disabled: boolean }> {
    return this.adminManagementService.setUserStatus(id, body);
  }
}
