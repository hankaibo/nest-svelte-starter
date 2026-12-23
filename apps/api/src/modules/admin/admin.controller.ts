import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { paginate } from '@shared/pagination.js';
import { zBody } from '@shared/zod-validation.pipe.js';
import { AccountPolicy } from '@modules/auth/policies/account.policy.js';
import { AdminService } from './admin.service.js';
import { AdminPolicy } from './policies/admin.policy.js';
import {
  adminUsersQuerySchema,
  setUserStatusSchema,
  updateUserRolesSchema,
  type AdminUsersQueryDto,
  type SetUserStatusDto,
  type UpdateUserRolesDto,
} from './dto/admin-users.dto.js';

@ApiTags('admin')
@ApiCookieAuth()
@Can(AccountPolicy, 'signedIn')
@Controller('admin/users')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get()
  @Can(AdminPolicy, 'manageUsers')
  @ApiOperation({ summary: 'List users (admin only, paginated, optional search)' })
  async list(@Query(zBody(adminUsersQuerySchema)) query: AdminUsersQueryDto) {
    const [rows, total] = await this.adminService.listUsers(query);
    return paginate(rows, total, query.page, query.limit);
  }

  @Patch(':id/roles')
  @Can(AdminPolicy, 'updateUserRoles')
  @ApiOperation({ summary: "Replace a user's roles (admin only)" })
  updateRoles(
    @CurrentUser('id') actorId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zBody(updateUserRolesSchema)) dto: UpdateUserRolesDto,
  ) {
    return this.adminService.updateRoles(actorId, id, dto.roles);
  }

  @Patch(':id/status')
  @Can(AdminPolicy, 'setUserStatus')
  @ApiOperation({ summary: 'Disable or re-enable a user; disabling ends all their sessions (admin only)' })
  setStatus(
    @CurrentUser('id') actorId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zBody(setUserStatusSchema)) dto: SetUserStatusDto,
  ) {
    return this.adminService.setStatus(actorId, id, dto.disabled);
  }
}
