import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthenticationGuard, Public } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type {
  AppleNotificationAck,
  AppleNotificationInput,
  AppleProductList,
  AppleRestoreInput,
  AppleRestoreResult,
  AppleSubscriptionView,
  AppleSyncInput,
  AppleSyncResult,
} from '@starter/contracts';
import {
  appleNotificationInputSchema,
  appleRestoreInputSchema,
  appleSyncInputSchema,
} from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';
import { ApiZodBody } from '@shared/zod-openapi.js';
import { AdminAuthGuard } from '@modules/platform-admin/admin-auth.guard.js';
import { CurrentMembership, MinRole, type Membership } from '@modules/tenants/membership.js';
import { TenantGuard } from '@modules/tenants/tenant.guard.js';
import { TenantPolicy } from '@modules/tenants/tenant-policy.js';
import { BillingNotificationsService } from './billing-notifications.service.js';
import { BillingService } from './billing.service.js';

@ApiTags('billing')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)
@Can(TenantPolicy, 'signedIn')
@Controller('tenants/:tenantId/billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('subscription')
  @MinRole('member')
  @ApiOperation({ summary: 'Current Apple subscription state and effective plan of the tenant' })
  getSubscription(@CurrentMembership() membership: Membership): Promise<AppleSubscriptionView> {
    return this.billing.getTenantSubscriptionView(membership.tenantId);
  }

  @Post('apple/sync')
  @HttpCode(200)
  @MinRole('owner')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @ApiOperation({
    summary: 'Verify a StoreKit 2 transaction JWS and apply its mapped plan to the tenant',
  })
  @ApiZodBody(appleSyncInputSchema)
  sync(
    @CurrentMembership() membership: Membership,
    @Body(zBody(appleSyncInputSchema)) body: AppleSyncInput,
  ): Promise<AppleSyncResult> {
    return this.billing.sync(membership.userId, membership.tenantId, body);
  }

  @Post('apple/restore')
  @HttpCode(200)
  @MinRole('owner')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({
    summary: 'Restore an Apple subscription after iOS AppStore.sync() from its current-entitlement JWS',
  })
  @ApiZodBody(appleRestoreInputSchema)
  restore(
    @CurrentMembership() membership: Membership,
    @Body(zBody(appleRestoreInputSchema)) body: AppleRestoreInput,
  ): Promise<AppleRestoreResult> {
    return this.billing.restore(membership.userId, membership.tenantId, body);
  }
}

@ApiTags('billing')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Can(TenantPolicy, 'signedIn')
@Controller('billing')
export class BillingCatalogController {
  constructor(private readonly billing: BillingService) {}

  @Get('products')
  @ApiOperation({ summary: 'Configured Apple productId -> internal planCode mappings' })
  listProducts(): AppleProductList {
    return this.billing.listProductMappings();
  }
}

/**
 * App Store Server Notifications V2 endpoint (public; authenticity is guaranteed by
 * Apple JWS signature verification, never by source IP or auth tokens). Also register
 * this URL in App Store Connect -> App information -> Server notifications.
 */
@ApiTags('billing')
@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('billing/apple')
export class BillingWebhookController {
  constructor(private readonly notifications: BillingNotificationsService) {}

  @Public()
  @Can.Anyone()
  @Post('notifications')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 300 } })
  @ApiOperation({ summary: 'App Store Server Notifications V2 callback (JWS verified, deduplicated)' })
  @ApiZodBody(appleNotificationInputSchema)
  handleNotification(
    @Body(zBody(appleNotificationInputSchema)) body: AppleNotificationInput,
  ): Promise<AppleNotificationAck> {
    return this.notifications.handle(body);
  }
}

@ApiTags('admin-billing')
@ApiBearerAuth()
@UseGuards(AdminAuthGuard)
@Controller('admin')
export class AdminBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('tenants/:id/subscription')
  @ApiOperation({ summary: 'Read a tenant Apple subscription and plan source (admin read-only)' })
  getSubscription(@Param('id', ParseUUIDPipe) id: string): Promise<AppleSubscriptionView> {
    return this.billing.getAdminSubscriptionView(id);
  }
}
