import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  adminAuditQuerySchema,
  adminEventsQuerySchema,
  adminFileQuerySchema,
  type AdminAuditQuery,
  type AdminEventsQuery,
  type AdminFileQuery,
} from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';
import { AdminAuthGuard } from '@modules/platform-admin/admin-auth.guard.js';
import { AdminInsightsService } from './admin-insights.service.js';

@ApiTags('admin-insights')
@ApiBearerAuth()
@UseGuards(AdminAuthGuard)
@Throttle({ default: { ttl: 60_000, limit: 60 } })
@Controller('admin')
export class AdminInsightsController {
  constructor(private readonly adminInsightsService: AdminInsightsService) {}

  @Get('files')
  @ApiOperation({ summary: 'List tenant files across all tenants with storage summary' })
  listFiles(@Query(zBody(adminFileQuerySchema)) query: AdminFileQuery) {
    return this.adminInsightsService.listFiles(query);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'List audit events across all tenants' })
  listAuditLogs(@Query(zBody(adminAuditQuerySchema)) query: AdminAuditQuery) {
    return this.adminInsightsService.listAuditLogs(query);
  }

  @Get('events')
  @ApiOperation({ summary: 'Outbox overview: pending messages and dead letters' })
  events(@Query(zBody(adminEventsQuerySchema)) query: AdminEventsQuery) {
    return this.adminInsightsService.eventsOverview(query.limit);
  }
}
