import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  changeMemberRoleSchema,
  type ChangeMemberRoleInput,
  type TenantMember,
} from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';
import { ApiZodBody } from '@shared/zod-openapi.js';
import { CurrentMembership, MinRole, type Membership } from './membership.js';
import { TenantGuard } from './tenant.guard.js';
import { TenantPolicy } from './tenant-policy.js';
import { MembersService } from './members.service.js';
import { TenantsService } from './tenants.service.js';

@ApiTags('tenant-members')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)
@Can(TenantPolicy, 'signedIn')
@Controller('tenants/:tenantId/members')
export class MembersController {
  constructor(
    private readonly tenantsService: TenantsService,
    private readonly membersService: MembersService,
  ) {}

  @Get()
  @MinRole('member')
  @ApiOperation({ summary: 'List active members of the tenant' })
  list(@CurrentMembership() membership: Membership): Promise<TenantMember[]> {
    return this.tenantsService.listMembers(membership);
  }

  @Patch(':userId')
  @MinRole('admin')
  @ApiOperation({ summary: 'Change a member role (admins manage admin/member; owners manage all)' })
  @ApiZodBody(changeMemberRoleSchema)
  changeRole(
    @CurrentMembership() membership: Membership,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body(zBody(changeMemberRoleSchema)) dto: ChangeMemberRoleInput,
  ): Promise<TenantMember> {
    return this.membersService.changeRole(membership, userId, dto.role);
  }

  @Delete(':userId')
  @HttpCode(204)
  @MinRole('admin')
  @ApiOperation({ summary: 'Remove a member; the last active owner cannot be removed' })
  remove(
    @CurrentMembership() membership: Membership,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    return this.membersService.remove(membership, userId);
  }
}