import { Body, Controller, Delete, Get, Header, HttpCode, UseGuards } from '@nestjs/common';
import { AuthenticationGuard, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { deleteAccountSchema, type AccountExport, type DeleteAccountInput } from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';
import { ApiZodBody } from '@shared/zod-openapi.js';
import type { SessionUser } from '@modules/tenant-auth/tenant-auth.types.js';
import { TenantPolicy } from '@modules/tenants/tenant-policy.js';
import { AccountService } from './account.service.js';

@ApiTags('account')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Can(TenantPolicy, 'signedIn')
@Controller('users/me')
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Get('export')
  @Header('Content-Disposition', 'attachment; filename="account-export.json"')
  @ApiOperation({ summary: 'Export the signed-in account: profile, memberships, files and business data' })
  export(@CurrentUser() user: SessionUser): Promise<AccountExport> {
    return this.accountService.exportAccount(user.id);
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete the signed-in account and dissolve personal tenants' })
  @ApiZodBody(deleteAccountSchema)
  delete(
    @CurrentUser() user: SessionUser,
    @Body(zBody(deleteAccountSchema)) body: DeleteAccountInput,
  ): Promise<void> {
    return this.accountService.deleteAccount(user.id, body);
  }
}
