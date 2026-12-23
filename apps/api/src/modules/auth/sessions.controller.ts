import { Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service.js';
import { AccountPolicy } from './policies/account.policy.js';

@Can(AccountPolicy, 'signedIn')
@ApiTags('auth')
@ApiCookieAuth()
@Controller('auth/sessions')
export class SessionsController {
  constructor(private readonly authService: AuthService) {}

  @Get()
  @ApiOperation({ summary: 'List live sessions ("where you are signed in")' })
  list(@CurrentUser('id') userId: string) {
    return this.authService.listSessions(userId);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke one of your sessions' })
  async revoke(@CurrentUser('id') userId: string, @Param('id') sessionId: string) {
    // Session ids are SHA-256 hex digests, not UUIDs: accept any id; ownership is checked in the service.
    await this.authService.revokeSession(userId, sessionId);
  }

  @Post('revoke-all')
  @HttpCode(200)
  @ApiOperation({ summary: 'Revoke all of your sessions' })
  async revokeAll(@CurrentUser('id') userId: string) {
    await this.authService.signOutEverywhere(userId);
    return { success: true };
  }
}
