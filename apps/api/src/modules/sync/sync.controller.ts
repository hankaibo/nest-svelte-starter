import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  syncPullQuerySchema,
  syncPushSchema,
  type SyncChangeList,
  type SyncPullQuery,
  type SyncPushInput,
  type SyncPushResponse,
} from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';
import { ApiZodBody } from '@shared/zod-openapi.js';
import { CurrentMembership, MinRole, type Membership } from '@modules/tenants/membership.js';
import { TenantGuard } from '@modules/tenants/tenant.guard.js';
import { TenantPolicy } from '@modules/tenants/tenant-policy.js';
import { SyncService } from './sync.service.js';

@ApiTags('sync')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)
@Can(TenantPolicy, 'signedIn')
@Controller('tenants/:tenantId/sync')
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Get('changes')
  @MinRole('member')
  @ApiOperation({ summary: 'Incrementally pull changes after a cursor (includes delete tombstones)' })
  pull(
    @CurrentMembership() membership: Membership,
    @Query(zBody(syncPullQuerySchema)) query: SyncPullQuery,
  ): Promise<SyncChangeList> {
    return this.syncService.pull(membership, query);
  }

  @Post('push')
  @HttpCode(200)
  @MinRole('member')
  @ApiOperation({
    summary: 'Push local changes idempotently; optional baseVersion enables conflict responses',
  })
  @ApiZodBody(syncPushSchema)
  push(
    @CurrentMembership() membership: Membership,
    @Body(zBody(syncPushSchema)) body: SyncPushInput,
  ): Promise<SyncPushResponse> {
    return this.syncService.push(membership, body);
  }
}
